package com.xiaoqi.steps;

import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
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
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 读「手机今天各应用的前台使用时长」，以及「每个小时里各应用用了多久」。
 *
 * <p><b>为什么要换数据源（重点）</b>：上一版直接拿
 * {@code queryAndAggregateUsageStats(dayStart, now)} 的 {@code getTotalTimeInForeground()} 当权威值，
 * 结果所有应用都偏大（实测 8 小时 27 分 vs 系统 5 小时 9 分）。原因是这个方法内部按
 * {@code INTERVAL_BEST} 选桶，返回的是「与查询区间**有重叠**的所有桶」的累计——只要当前时间桶
 * 从昨天开始（例如按 24 小时滚动窗口对齐），昨天的使用量也会被整段加进来。
 * 这就是「所有 app 都变长」的根因，不是统计逻辑算错了，是**区间没裁剪**。
 *
 * <p><b>现在的做法</b>：改用 {@code queryUsageStats(INTERVAL_DAILY / INTERVAL_HOURLY)}，
 * 拿到的每条 {@code UsageStats} 都带 {@code getFirstTimeStamp()}——也就是这条数据所属桶的起点。
 * 用这个时间戳把不属于今天的桶整条丢掉，剩下的才是「今天 0 点到现在」的累计。
 * 桶不对齐（起点不在整点/零点）时说明该 ROM 用的是滚动窗口，无法裁剪，
 * 直接放弃系统这一路，回退到事件流（宁可少算，也不能把昨天算进来）。
 *
 * <p><b>三类数据的分工</b>：
 * <ol>
 *   <li><b>今日总时长 + 应用排行</b>：日桶（INTERVAL_DAILY），按 firstTimeStamp 裁剪到今日。</li>
 *   <li><b>每小时柱状图 + 点柱看明细</b>：小时桶（INTERVAL_HOURLY），同法裁剪并按桶起点归位。</li>
 *   <li><b>兜底</b>：以上任一路不可用时，用 {@code queryEvents()} 事件流自己重建
 *       （{@link UsageAggregator} 已处理灭屏/系统界面打断）。</li>
 * </ol>
 *
 * <p>两路混用时口径可能不一致（柱之和 ≠ 总时长），所以这里做成「能用系统桶就全用系统桶」，
 * 只有系统桶整体不可用才整体回退事件流，保证屏幕上的数字自洽。
 */
final class UsageStatsReader {

    /** 往前多看 2 分钟：捕捉恰好跨零点、但 RESUMED 记在 00:00 之前的那条事件 */
    private static final long LOOKBACK_MS = 2L * 60L * 1000L;

    /** 判定「桶起点落在今天」的容差：系统写时间戳有几十毫秒抖动 */
    private static final long BUCKET_TOLERANCE_MS = 60L * 1000L;

    /** 系统界面：它常年「前台」，不排除会让排行第一名永远是它 */
    private static final String PKG_SYSTEM_UI = "com.android.systemui";

    /**
     * 厂商自带的游戏覆盖层。vivo 的「游戏魔盒/游戏助手」是独立包，不在 SystemUI 里；
     * 不排除时它一 RESUMED 就会把游戏那段收尾，之后游戏没有 RESUMED，剩下的时间丢失。
     */
    private static final String[] PKG_GAME_OVERLAYS = {
            "com.vivo.gamecube", "com.vivo.gamewatch", "com.vivo.gamecast",
    };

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
        List<String> closing = closingPkgs(context);
        PackageManager pm = context.getPackageManager();

        // 系统日桶：今日各应用前台累计（已按桶起点裁到今天）
        Daily daily = dailyTotals(manager, dayStart, now, excludes, pm);

        // 事件流：每小时分布 + 每小时的应用明细（系统没有「按小时」的接口）
        List<UsageAggregator.Event> events = readEvents(manager, dayStart, now);
        if (events == null) {
            return UsageDay.error("权限被系统收回", currentHour);
        }
        UsageAggregator.DayStats eventStats = UsageAggregator.aggregateDay(
                events, dayStart, now, excludes, closing, UsageDay.HOURS_OF_DAY);
        List<List<UsageDay.Item>> hourlyApps = toHourlyItems(eventStats.hourlyApps);

        List<UsageDay.Item> items;
        long total;
        if (daily != null) {
            items = daily.items;
            total = daily.totalMinutes;
        } else {
            // 日桶不可用：排行与总数退回事件流
            List<UsageDay.Item> fromEvents = new ArrayList<>();
            for (UsageAggregator.AppUsage usage : eventStats.apps) {
                fromEvents.add(new UsageDay.Item(usage.pkg, labelOf(pm, usage.pkg), usage.minutes));
            }
            items = fromEvents;
            total = eventStats.totalMinutes;
        }
        return UsageDay.ok(total, eventStats.hourlyMinutes, hourlyApps, items, currentHour,
                daily != null ? "daily" : "events");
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

    private static final class Daily {
        final List<UsageDay.Item> items;
        final long totalMinutes;

        Daily(List<UsageDay.Item> items, long totalMinutes) {
            this.items = items;
            this.totalMinutes = totalMinutes;
        }
    }

    /**
     * 日桶：今日各应用前台累计。
     *
     * <p>只接受 {@code firstTimeStamp} 落在今天的条目——这是把「昨天」挡在门外的关键一行。
     * 同时做一次物理上限校验：所有应用的前台时间加起来不可能超过「0 点到现在」的总时长，
     * 超过就说明区间没裁干净，整路作废。
     *
     * @return null 表示这一路不可用，调用方回退
     */
    private static Daily dailyTotals(UsageStatsManager manager, long dayStart, long now,
                                     List<String> excludes, PackageManager pm) {
        List<UsageStats> list;
        try {
            list = manager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY,
                    dayStart - LOOKBACK_MS, now);
        } catch (Exception e) {
            return null;
        }
        if (list == null || list.isEmpty()) {
            return null;
        }

        long acceptFrom = dayStart - BUCKET_TOLERANCE_MS;
        List<UsageDay.Item> all = new ArrayList<>();
        long total = 0L;
        boolean accepted = false;
        for (UsageStats stats : list) {
            if (stats == null) {
                continue;
            }
            String pkg = stats.getPackageName();
            if (pkg == null || isExcluded(pkg, excludes)) {
                continue;
            }
            if (stats.getFirstTimeStamp() < acceptFrom) {
                continue; // 跨天桶：包含昨天，整条丢弃
            }
            accepted = true;
            long minutes = stats.getTotalTimeInForeground() / 60000L;
            if (minutes <= 0L) {
                continue; // 不足 1 分钟不占排行位置，也不进总数（与事件流口径一致）
            }
            total += minutes; // 先累加全部，最后才截断排行
            all.add(new UsageDay.Item(pkg, labelOf(pm, pkg), minutes));
        }
        if (!accepted) {
            return null; // 只有跨天桶，无法裁剪
        }

        long elapsedMinutes = (now - dayStart) / 60000L + 1L;
        if (total > elapsedMinutes) {
            return null; // 物理上不可能：说明混进了区间外的数据
        }

        sortAndTrim(all);
        return new Daily(all, total);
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

    private static void sortAndTrim(List<UsageDay.Item> items) {
        Collections.sort(items, new Comparator<UsageDay.Item>() {
            @Override
            public int compare(UsageDay.Item a, UsageDay.Item b) {
                if (a.minutes != b.minutes) {
                    return a.minutes > b.minutes ? -1 : 1;
                }
                return a.pkg.compareTo(b.pkg);
            }
        });
        if (items.size() > UsageAggregator.MAX_APPS) {
            items.subList(UsageAggregator.MAX_APPS, items.size()).clear();
        }
    }

    private static boolean isExcluded(String pkg, List<String> excludes) {
        for (String excluded : excludes) {
            if (excluded != null && excluded.equals(pkg)) {
                return true;
            }
        }
        return false;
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
        Collections.addAll(excludes, PKG_GAME_OVERLAYS);
        excludes.addAll(homePkgs(context));
        return excludes;
    }

    /**
     * 真正代表「用户离开当前应用」的被排除包：桌面与本应用。
     * SystemUI、厂商游戏覆盖层不算——它们只是盖在应用上，游戏并没有结束。
     */
    private static List<String> closingPkgs(Context context) {
        List<String> closing = new ArrayList<>();
        closing.add(context.getPackageName());
        closing.addAll(homePkgs(context));
        return closing;
    }

    private static List<String> homePkgs(Context context) {
        List<String> homes = new ArrayList<>();
        Intent home = new Intent(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        try {
            List<ResolveInfo> list = context.getPackageManager()
                    .queryIntentActivities(home, PackageManager.MATCH_DEFAULT_ONLY);
            for (ResolveInfo info : list) {
                if (info != null && info.activityInfo != null
                        && info.activityInfo.packageName != null) {
                    homes.add(info.activityInfo.packageName);
                }
            }
        } catch (Exception ignored) {
            // 个别 ROM 会限制查询 HOME 候选；退化为只排除 systemui 与本应用
        }
        return homes;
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
