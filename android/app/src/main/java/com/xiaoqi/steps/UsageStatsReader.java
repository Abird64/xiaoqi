package com.xiaoqi.steps;

import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import com.xiaoqi.steps.core.UsageAggregator;
import com.xiaoqi.steps.core.UsageDay;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 读「手机今天各应用的前台使用时长」，以及「每个小时里各应用用了多久」。
 *
 * <p><b>为什么总时长、排行、每小时分布全部统一走事件流</b>：
 * <ol>
 *   <li>旧版直接拿 {@code queryAndAggregateUsageStats(dayStart, now)} 的
 *       {@code getTotalTimeInForeground()} 当权威值，所有应用都偏大（实测 8 小时 27 分
 *       vs 系统 5 小时 9 分）——内部按 {@code INTERVAL_BEST} 选桶，把与区间有重叠的桶
 *       （含昨天）整段加了进来。</li>
 *   <li>改用 {@code queryUsageStats(INTERVAL_DAILY)} 再按 {@code getFirstTimeStamp()} 裁到今天后，
 *       数字又变得明显偏小且缺应用（实测 2026-12-27：小栖显示总 1 小时 56 分、排行
 *       王者 54 分 / 抖音 47 分 / 部落冲突 13 分、微信 0 分；系统「使用统计」是
 *       抖音 5 小时 24 分 / 王者 4 小时 28 分 / 微信 35 分 / 部落冲突 35 分）。
 *       说明 iQOO/OriginOS 的日桶时间戳语义和 AOSP 不一致，部分桶被裁掉，不可依赖。</li>
 *   <li>事件流的量级明显更接近系统（当天事件流抖音约 5 小时、系统 5 小时 24 分），
 *       只是被「单一前台游标」在王者小窗/游戏助手共存时丢掉了大段王者时长。</li>
 * </ol>
 *
 * <p><b>现在的口径</b>：事件流（{@code queryEvents()}）一次算出三样东西，天然自洽
 * （排行之和 = 总时长、每小时明细之和 = 每小时柱子）：
 * <ul>
 *   <li>系统事件齐全，按包各自成对计时（见 {@link UsageAggregator}）；</li>
 *   <li>跨应用多窗口同时在前台时各自计时，这与系统「使用统计」按应用累计的口径一致。</li>
 * </ul>
 */
final class UsageStatsReader {

    /** 往前多看 2 分钟：捕捉恰好跨零点、但 RESUMED 记在 00:00 之前的那条事件 */
    private static final long LOOKBACK_MS = 2L * 60L * 1000L;

    /** 系统界面：它常年「前台」，不排除会让排行第一名永远是它 */
    private static final String PKG_SYSTEM_UI = "com.android.systemui";

    private UsageStatsReader() {
    }

    static UsageDay read(Context context) {
        int currentHour = LocalTime.now(ZoneId.systemDefault()).getHour();
        if (!Permissions.hasUsageAccess(context)) {
            return UsageDay.noAccess(currentHour);
        }
        UsageStatsManager manager =
                (UsageStatsManager) context.getSystemService(Context.USAGE_STATS_SERVICE);
        if (manager == null) {
            return UsageDay.error("系统未提供使用情况服务", currentHour);
        }

        long now = System.currentTimeMillis();
        long dayStart = dayStartMs(now);
        List<String> excludes = excludePkgs(context);
        PackageManager pm = context.getPackageManager();

        List<UsageAggregator.Event> events = readEvents(manager, dayStart, now);
        if (events == null) {
            return UsageDay.error("权限被系统收回", currentHour);
        }
        UsageAggregator.DayStats eventStats = UsageAggregator.aggregateDay(
                events, dayStart, now, excludes, UsageDay.HOURS_OF_DAY);

        List<UsageDay.Item> items = new ArrayList<>();
        for (UsageAggregator.AppUsage usage : eventStats.apps) {
            items.add(new UsageDay.Item(usage.pkg, labelOf(pm, usage.pkg), usage.minutes));
        }
        List<List<UsageDay.Item>> hourlyApps = toHourlyItems(eventStats.hourlyApps);

        return UsageDay.ok(eventStats.totalMinutes, eventStats.hourlyMinutes,
                hourlyApps, items, currentHour);
    }

    /** 读事件流；返回 null 表示权限/服务异常（与「今天没有事件」区分开）。 */
    private static List<UsageAggregator.Event> readEvents(UsageStatsManager manager,
                                                          long dayStart, long now) {
        List<UsageAggregator.Event> events = new ArrayList<>();
        try {
            UsageEvents usageEvents = manager.queryEvents(dayStart - LOOKBACK_MS, now);
            if (usageEvents == null) {
                return events;
            }
            UsageEvents.Event event = new UsageEvents.Event();
            while (usageEvents.hasNextEvent()) {
                usageEvents.getNextEvent(event);
                int type = event.getEventType();
                if (type != UsageAggregator.TYPE_RESUMED
                        && type != UsageAggregator.TYPE_PAUSED
                        && type != UsageAggregator.TYPE_SCREEN_OFF) {
                    continue;
                }
                String pkg = event.getPackageName();
                if (pkg == null || pkg.isEmpty()) {
                    continue;
                }
                // 必须立刻复制字段：nextEvent 复用的是同一个 Event 对象
                events.add(new UsageAggregator.Event(event.getTimeStamp(), pkg, type));
            }
        } catch (SecurityException e) {
            // 某些 ROM 在权限被收回时会抛 SecurityException，而不是安静返回空
            return null;
        } catch (Exception e) {
            return null;
        }
        return events;
    }

    private static List<List<UsageDay.Item>> toHourlyItems(
            List<List<UsageAggregator.AppUsage>> source) {
        List<List<UsageDay.Item>> result = new ArrayList<>(UsageDay.HOURS_OF_DAY);
        for (int i = 0; i < UsageDay.HOURS_OF_DAY; i++) {
            if (source == null || i >= source.size() || source.get(i) == null) {
                result.add(Collections.<UsageDay.Item>emptyList());
                continue;
            }
            List<UsageDay.Item> items = new ArrayList<>();
            for (UsageAggregator.AppUsage usage : source.get(i)) {
                items.add(new UsageDay.Item(usage.pkg, null, usage.minutes));
            }
            result.add(items);
        }
        return result;
    }

    /**
     * 要排除的包：本应用、系统界面、所有桌面（Launcher）。
     *
     * <p>桌面的识别方式是「能响应 ACTION_MAIN + CATEGORY_HOME 的应用」。
     * 用户明确要求「不算桌面」，所以把所有 HOME 候选都排掉，而不是只排默认那一个
     * ——换过桌面的手机可能有两个候选。
     */
    private static List<String> excludePkgs(Context context) {
        List<String> excludes = new ArrayList<>();
        excludes.add(context.getPackageName());
        excludes.add(PKG_SYSTEM_UI);
        Intent home = new Intent(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        try {
            List<ResolveInfo> homes = context.getPackageManager()
                    .queryIntentActivities(home, PackageManager.MATCH_DEFAULT_ONLY);
            for (ResolveInfo info : homes) {
                if (info != null && info.activityInfo != null
                        && info.activityInfo.packageName != null) {
                    excludes.add(info.activityInfo.packageName);
                }
            }
        } catch (Exception ignored) {
            // 个别 ROM 会限制查询 HOME 候选；退化为只排除 systemui 与本应用
        }
        return excludes;
    }

    /** 当天 00:00（本地时区）的毫秒时间戳。minSdk 26 起 java.time 可用，不需要 desugaring。 */
    static long dayStartMs(long nowMs) {
        ZoneId zone = ZoneId.systemDefault();
        return LocalDate.now(zone).atStartOfDay(zone).toInstant().toEpochMilli();
    }

    /**
     * 包名 → 应用显示名。
     *
     * <p>Android 11 起有「包可见性」限制：没有在 {@code <queries>} 里声明、
     * 也没有 QUERY_ALL_PACKAGES 时，即使知道包名也拿不到名字。拿不到就退回包名尾段，
     * 保证列表不会出现空行。
     */
    static String labelOf(PackageManager pm, String pkg) {
        try {
            ApplicationInfo info = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(info);
            if (label != null && label.length() > 0) {
                return label.toString();
            }
        } catch (Exception ignored) {
            // 包不可见 / 已卸载，走下面的回退
        }
        int dot = pkg.lastIndexOf('.');
        if (dot >= 0 && dot < pkg.length() - 1) {
            return pkg.substring(dot + 1);
        }
        return pkg;
    }
}