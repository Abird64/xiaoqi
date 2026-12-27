package com.xiaoqi.steps.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 「今天用了多久手机」的一次查询结果，供界面直接渲染。
 *
 * <p><b>为什么要区分 state</b>：没有「使用情况访问权限」时，
 * {@code UsageStatsManager} 不抛异常、只返回空列表。如果只看「列表为空」，
 * 代码会把「没权限」误判成「今天一分钟都没用」——这是最容易把测试报告做成假结论的地方。
 */
public final class UsageDay {

    /** 没有「使用情况访问权限」，数据不可得 */
    public static final int STATE_NO_ACCESS = 0;
    /** 查询成功（可能是真的 0 分钟） */
    public static final int STATE_OK = 1;
    /** 查询失败（系统服务异常 / 权限被收回） */
    public static final int STATE_ERROR = 2;

    public static final int HOURS_OF_DAY = 24;

    public final int state;
    public final long totalMinutes;
    /** 长度 24：第 i 个小时用了多少分钟 */
    public final long[] hourlyMinutes;
    /** 长度 24：第 i 个小时里各应用的分钟数（点柱子看详情用）；label 可能为 null，展示时再解析 */
    public final List<List<Item>> hourlyApps;
    public final List<Item> apps;
    /** 当前小时（0~23），柱状图用它区分「已过去」和「还没到」 */
    public final int currentHour;
    /** 出错时的短说明；正常时为 null */
    public final String message;
    /** 今日排行/总时长/top_apps 的来源："daily"（系统日桶）或 "events"（事件流兜底） */
    public final String dataSource;

    private UsageDay(int state, long totalMinutes, long[] hourlyMinutes,
                     List<List<Item>> hourlyApps, List<Item> apps,
                     int currentHour, String message, String dataSource) {
        this.state = state;
        this.totalMinutes = totalMinutes;
        this.hourlyMinutes = hourlyMinutes;
        this.hourlyApps = hourlyApps;
        this.apps = apps;
        this.currentHour = currentHour;
        this.message = message;
        this.dataSource = dataSource;
    }

    /** 排行里的一行：包名 + 显示名 + 分钟。图标由界面按包名去取。 */
    public static final class Item {
        public final String pkg;
        public final String label;
        public final long minutes;

        public Item(String pkg, String label, long minutes) {
            this.pkg = pkg;
            this.label = label;
            this.minutes = minutes;
        }
    }

    private static List<List<Item>> emptyHourly() {
        List<List<Item>> list = new ArrayList<>(HOURS_OF_DAY);
        for (int i = 0; i < HOURS_OF_DAY; i++) {
            list.add(Collections.<Item>emptyList());
        }
        return Collections.unmodifiableList(list);
    }

    public static UsageDay noAccess(int currentHour) {
        return new UsageDay(STATE_NO_ACCESS, 0L, new long[HOURS_OF_DAY],
                emptyHourly(), Collections.<Item>emptyList(), currentHour, "未授权", null);
    }

    public static UsageDay error(String message, int currentHour) {
        String text = (message == null || message.isEmpty()) ? "查询失败" : message;
        return new UsageDay(STATE_ERROR, 0L, new long[HOURS_OF_DAY],
                emptyHourly(), Collections.<Item>emptyList(), currentHour, text, null);
    }

    public static UsageDay ok(long totalMinutes, long[] hourlyMinutes,
                             List<Item> apps, int currentHour) {
        return ok(totalMinutes, hourlyMinutes, null, apps, currentHour, null);
    }

    public static UsageDay ok(long totalMinutes, long[] hourlyMinutes,
                             List<List<Item>> hourlyApps, List<Item> apps, int currentHour) {
        return ok(totalMinutes, hourlyMinutes, hourlyApps, apps, currentHour, null);
    }

    public static UsageDay ok(long totalMinutes, long[] hourlyMinutes,
                             List<List<Item>> hourlyApps, List<Item> apps, int currentHour,
                             String dataSource) {
        long[] hourly = new long[HOURS_OF_DAY];
        if (hourlyMinutes != null) {
            System.arraycopy(hourlyMinutes, 0, hourly, 0,
                    Math.min(hourlyMinutes.length, HOURS_OF_DAY));
        }
        List<Item> copy = apps == null ? new ArrayList<Item>() : new ArrayList<>(apps);

        List<List<Item>> hourlyDetail = new ArrayList<>(HOURS_OF_DAY);
        for (int i = 0; i < HOURS_OF_DAY; i++) {
            List<Item> slot = null;
            if (hourlyApps != null && i < hourlyApps.size()) {
                slot = hourlyApps.get(i);
            }
            hourlyDetail.add(slot == null
                    ? Collections.<Item>emptyList()
                    : Collections.unmodifiableList(new ArrayList<>(slot)));
        }

        return new UsageDay(STATE_OK, totalMinutes, hourly,
                Collections.unmodifiableList(hourlyDetail),
                Collections.unmodifiableList(copy), currentHour, null, dataSource);
    }
}
