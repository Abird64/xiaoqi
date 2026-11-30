package com.xiaoqi.steps.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 应用使用时长聚合：把系统的 UsageEvents 事件流，折成「当天各应用的前台分钟数」、
 * 「每个小时用了多少分钟」以及「每个小时里各应用各用了几分钟」。
 *
 * <p>为什么单独拆出来：这里全是边界条件（跨零点、灭屏不暂停、事件缺 PAUSED、
 * 窗口外事件、系统界面抢占前台），而且**不碰任何 Android API**，所以可以在电脑上用
 * javac + 假事件列表直接跑，不用装手机、不用连设备。
 *
 * <p>事件类型沿用 {@code android.app.usage.UsageEvents.Event} 的常量值（API 21~34 稳定）：
 * <ul>
 *   <li>1  ACTIVITY_RESUMED（旧名 MOVE_TO_FOREGROUND）</li>
 *   <li>2  ACTIVITY_PAUSED（旧名 MOVE_TO_BACKGROUND）</li>
 *   <li>16 SCREEN_NON_INTERACTIVE（灭屏）</li>
 * </ul>
 *
 * <p><b>为什么必须处理灭屏事件</b>：屏幕熄灭时，系统往往不会立刻给前台应用发 PAUSED，
 * 而是等解锁后才补发。如果不把「灭屏」当作一次收尾，锁屏一整晚的时间会被算进最后
 * 那个应用，出现「微信 8 小时」这种明显虚高的数字。
 *
 * <p><b>为什么桌面/系统界面的事件要跳过</b>：它们一 RESUMED 就把真实应用那段收尾，
 * 而系统界面（通知横幅、游戏助手、低电量弹窗）之后不会让游戏重新 RESUMED，
 * 剩下时间就永久丢掉了——实测「玩 30 分钟只记 10 分钟」。
 */
public final class UsageAggregator {

    public static final int TYPE_RESUMED = 1;
    public static final int TYPE_PAUSED = 2;
    public static final int TYPE_SCREEN_OFF = 16;

    /** 排行条数上限 */
    public static final int MAX_APPS = 8;

    public static final int HOUR_MS = 60 * 60 * 1000;

    /** 单段上限：防御「缺少 PAUSED」的脏数据（超过 8 小时视为异常，不累加） */
    private static final long MAX_SESSION_MS = 8L * 60L * 60L * 1000L;

    private UsageAggregator() {
    }

    /** 一条原始事件。字段刻意保持极简，方便测试里手写构造。 */
    public static final class Event {
        public final long ts;
        public final String pkg;
        public final int type;

        public Event(long ts, String pkg, int type) {
            this.ts = ts;
            this.pkg = pkg;
            this.type = type;
        }
    }

    /** 单个应用的统计结果。 */
    public static final class AppUsage {
        public final String pkg;
        public final long minutes;

        public AppUsage(String pkg, long minutes) {
            this.pkg = pkg;
            this.minutes = minutes;
        }
    }

    /** 只含应用排行的结果（供单测与只关心排行的调用方使用）。 */
    public static final class Result {
        public final long totalMinutes;
        public final List<AppUsage> apps;

        public Result(long totalMinutes, List<AppUsage> apps) {
            this.totalMinutes = totalMinutes;
            this.apps = apps;
        }

        public static Result empty() {
            return new Result(0L, Collections.<AppUsage>emptyList());
        }
    }

    /**
     * 一整天的统计：总分钟 + 每小时分钟 + 应用排行 + 每小时的应用明细。
     *
     * <p>hourlyMinutes 的长度为 {@code hourCount}，索引 i 表示当地
     * [dayStart + i 小时, dayStart + (i+1) 小时) 区间内的前台分钟数。
     *
     * <p>hourlyApps 与 hourlyMinutes 等长，第 i 项是这一小时里各应用的分钟数
     * （已按分钟降序、截断到 MAX_APPS）。点柱状图看详情用它。
     */
    public static final class DayStats {
        public final long totalMinutes;
        public final long[] hourlyMinutes;
        public final List<AppUsage> apps;
        public final List<List<AppUsage>> hourlyApps;

        public DayStats(long totalMinutes, long[] hourlyMinutes, List<AppUsage> apps,
                        List<List<AppUsage>> hourlyApps) {
            this.totalMinutes = totalMinutes;
            this.hourlyMinutes = hourlyMinutes;
            this.apps = apps;
            this.hourlyApps = hourlyApps;
        }

        public static DayStats empty(int hourCount) {
            int buckets = Math.max(hourCount, 0);
            return new DayStats(0L, new long[buckets],
                    Collections.<AppUsage>emptyList(),
                    emptyHourlyApps(buckets));
        }
    }

    private static List<List<AppUsage>> emptyHourlyApps(int hourCount) {
        int buckets = Math.max(hourCount, 0);
        List<List<AppUsage>> list = new ArrayList<>(buckets);
        for (int i = 0; i < buckets; i++) {
            list.add(Collections.<AppUsage>emptyList());
        }
        return Collections.unmodifiableList(list);
    }

    /** 只聚合应用排行，不含小时分布。 */
    public static Result aggregate(List<Event> events, long windowStartMs, long windowEndMs,
                                   String excludePkg) {
        List<String> excludes = excludePkg == null
                ? null : Collections.singletonList(excludePkg);
        DayStats stats = aggregateDay(events, windowStartMs, windowEndMs, excludes, 0);
        return new Result(stats.totalMinutes, stats.apps);
    }

    /**
     * 聚合一整天的数据，包含每小时的总量与每小时的应用明细。
     *
     * @param events        系统事件（顺序不限，内部会排序）
     * @param windowStartMs 当天 00:00 的毫秒时间戳
     * @param windowEndMs   统计终点（一般是「现在」）
     * @param excludePkgs   要排除的包名（桌面、SystemUI、本应用…）；null 表示不排除
     * @param hourCount     小时桶数量（24 表示从 0 点切到 24 点）；传 0 表示不需要小时分布
     */
    public static DayStats aggregateDay(List<Event> events, long windowStartMs, long windowEndMs,
                                        List<String> excludePkgs, int hourCount) {
        long start = Math.min(windowStartMs, windowEndMs);
        long end = Math.max(windowStartMs, windowEndMs);
        int buckets = Math.max(hourCount, 0);
        long[] hourly = new long[buckets];
        Map<Integer, Map<String, Long>> hourPkgs = new HashMap<>();
        if (events == null || events.isEmpty() || end <= start) {
            return new DayStats(0L, hourly, Collections.<AppUsage>emptyList(),
                    emptyHourlyApps(buckets));
        }

        List<Event> sorted = new ArrayList<>(events);
        Collections.sort(sorted, new Comparator<Event>() {
            @Override
            public int compare(Event a, Event b) {
                if (a.ts != b.ts) {
                    return a.ts < b.ts ? -1 : 1;
                }
                return 0;
            }
        });

        Map<String, Long> perPkgMs = new HashMap<>();
        String openPkg = null;
        long openSince = 0L;

        for (Event e : sorted) {
            if (e.ts >= end) {
                break; // 之后的事件都在窗口外
            }
            // 桌面 / 系统界面 / 本应用不参与「谁在前台」这个游标。
            // 否则它们一 RESUMED 就把真实应用那一段提前收尾；而系统界面（通知横幅、
            // 游戏助手、低电量弹窗）一直待在前台，不会给被打断的应用重新发 RESUMED，
            // 于是剩下的时间永久丢失——这就是「实际玩 30 分钟只记 10 分钟」的主因。
            if (e.type != TYPE_SCREEN_OFF && isExcluded(e.pkg, excludePkgs)) {
                continue;
            }
            long ts = Math.max(e.ts, start);

            if (e.type == TYPE_RESUMED) {
                if (openPkg != null) {
                    // 上一个应用没有收到 PAUSED 就切走了：算到此刻为止
                    addSession(perPkgMs, hourly, hourPkgs, start, end, buckets,
                            openPkg, openSince, ts, excludePkgs);
                }
                openPkg = e.pkg;
                openSince = ts;
            } else if (e.type == TYPE_PAUSED) {
                if (openPkg != null && openPkg.equals(e.pkg)) {
                    addSession(perPkgMs, hourly, hourPkgs, start, end, buckets,
                            openPkg, openSince, ts, excludePkgs);
                    openPkg = null;
                }
            } else if (e.type == TYPE_SCREEN_OFF) {
                if (openPkg != null) {
                    // 灭屏视为收尾，否则锁屏时间会被算进最后一个应用
                    addSession(perPkgMs, hourly, hourPkgs, start, end, buckets,
                            openPkg, openSince, ts, excludePkgs);
                    openPkg = null;
                }
            }
        }

        // 窗口末尾仍未收尾（应用还在前台）：算到 end
        if (openPkg != null) {
            addSession(perPkgMs, hourly, hourPkgs, start, end, buckets,
                    openPkg, openSince, end, excludePkgs);
        }

        long totalMs = 0L;
        for (Long value : perPkgMs.values()) {
            totalMs += value;
        }

        List<AppUsage> apps = new ArrayList<>();
        for (Map.Entry<String, Long> entry : perPkgMs.entrySet()) {
            long minutes = entry.getValue() / 60000L;
            if (minutes <= 0) {
                continue; // 不足 1 分钟不单独列出
            }
            apps.add(new AppUsage(entry.getKey(), minutes));
        }
        sortAndTrim(apps);

        // 桶内累加时用的是毫秒（切分才准），对外统一换成「分钟」，
        // 否则调用方拿毫秒当分钟画图，柱子比例会整体失真。
        long[] hourlyMinutes = new long[buckets];
        for (int i = 0; i < buckets; i++) {
            hourlyMinutes[i] = hourly[i] / 60000L;
        }

        return new DayStats(totalMs / 60000L, hourlyMinutes,
                Collections.unmodifiableList(apps), buildHourlyApps(hourPkgs, buckets));
    }

    private static void sortAndTrim(List<AppUsage> apps) {
        Collections.sort(apps, new Comparator<AppUsage>() {
            @Override
            public int compare(AppUsage a, AppUsage b) {
                if (a.minutes != b.minutes) {
                    return a.minutes > b.minutes ? -1 : 1; // 分钟降序
                }
                return a.pkg.compareTo(b.pkg); // 同分钟按包名，保证结果稳定
            }
        });
        if (apps.size() > MAX_APPS) {
            apps.subList(MAX_APPS, apps.size()).clear();
        }
    }

    private static List<List<AppUsage>> buildHourlyApps(Map<Integer, Map<String, Long>> hourPkgs,
                                                        int buckets) {
        if (buckets <= 0) {
            return Collections.<List<AppUsage>>emptyList();
        }
        List<List<AppUsage>> result = new ArrayList<>(buckets);
        for (int hour = 0; hour < buckets; hour++) {
            Map<String, Long> map = hourPkgs.get(hour);
            if (map == null || map.isEmpty()) {
                result.add(Collections.<AppUsage>emptyList());
                continue;
            }
            List<AppUsage> items = new ArrayList<>();
            for (Map.Entry<String, Long> entry : map.entrySet()) {
                long minutes = entry.getValue() / 60000L;
                if (minutes <= 0) {
                    continue;
                }
                items.add(new AppUsage(entry.getKey(), minutes));
            }
            sortAndTrim(items);
            result.add(Collections.unmodifiableList(items));
        }
        return Collections.unmodifiableList(result);
    }

    private static void addSession(Map<String, Long> perPkgMs, long[] hourly,
                                   Map<Integer, Map<String, Long>> hourPkgs,
                                   long windowStart, long windowEnd, int hourCount,
                                   String pkg, long fromRaw, long toRaw,
                                   List<String> excludePkgs) {
        if (pkg == null || isExcluded(pkg, excludePkgs)) {
            return;
        }
        long from = Math.max(fromRaw, windowStart);
        long to = Math.min(toRaw, windowEnd);
        if (to <= from) {
            return;
        }
        long duration = to - from;
        if (duration > MAX_SESSION_MS) {
            return; // 脏数据：长时间没收到 PAUSED，宁可不计也不虚高
        }
        Long previous = perPkgMs.get(pkg);
        perPkgMs.put(pkg, (previous == null ? 0L : previous) + duration);
        addToBuckets(hourly, hourPkgs, windowStart, from, to, hourCount, pkg);
    }

    /** 把一段区间按小时切开，累加到对应桶里（一段可能横跨多个小时）。 */
    private static void addToBuckets(long[] hourly, Map<Integer, Map<String, Long>> hourPkgs,
                                     long windowStart, long from, long to,
                                     int hourCount, String pkg) {
        if (hourCount <= 0 || hourly == null || hourly.length == 0) {
            return;
        }
        int index = (int) ((from - windowStart) / HOUR_MS);
        long cursor = from;
        while (cursor < to && index >= 0 && index < hourCount) {
            long bucketEnd = windowStart + ((long) (index + 1)) * HOUR_MS;
            long segmentEnd = Math.min(to, bucketEnd);
            if (segmentEnd > cursor) {
                long segment = segmentEnd - cursor;
                hourly[index] += segment;
                if (hourPkgs != null && pkg != null) {
                    Map<String, Long> map = hourPkgs.get(index);
                    if (map == null) {
                        map = new HashMap<>();
                        hourPkgs.put(index, map);
                    }
                    Long prev = map.get(pkg);
                    map.put(pkg, (prev == null ? 0L : prev) + segment);
                }
                cursor = segmentEnd;
            }
            index++;
        }
    }

    private static boolean isExcluded(String pkg, List<String> excludePkgs) {
        if (excludePkgs == null || excludePkgs.isEmpty()) {
            return false;
        }
        for (String excluded : excludePkgs) {
            if (excluded != null && excluded.equals(pkg)) {
                return true;
            }
        }
        return false;
    }
}
