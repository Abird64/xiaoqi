package com.xiaoqi.steps;

import android.content.Context;
import android.content.pm.PackageManager;
import android.util.Log;

import com.xiaoqi.steps.core.SyncClient;
import com.xiaoqi.steps.core.UsageDay;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 把本机 Today 的应用使用情况整理成上报载荷。
 *
 * <p>只有 UsageDay.STATE_OK 才返回对象；没有「使用情况访问权限」或读取失败时
 * 返回 null，请求体里就不带应用时长字段，电脑端显示「无数据」而不是 0。
 * 读取失败也不能阻断步数同步。</p>
 *
 * <p>除了总量和 24 个小时桶，还会带上：</p>
 * <ul>
 *   <li>当日使用排行（最多 5 条，带应用显示名）；</li>
 *   <li>24 个小时，每个小时的应用明细（最多 8 条，带应用显示名）。</li>
 * </ul>
 * 电脑端用逐小时明细直接展开九个时段的应用时长和占比，不再需要点柱子。
 */
final class UsageSync {

    private static final String TAG = "XiaoqiSteps";
    private static final int MAX_TOP_APPS = 8;
    private static final int MAX_HOUR_APPS = 8;

    private UsageSync() {
    }

    static SyncClient.Usage read(Context context) {
        try {
            UsageDay day = UsageStatsReader.read(context);
            if (day == null || day.state != UsageDay.STATE_OK) {
                return null;
            }
            PackageManager pm = context.getPackageManager();
            Map<String, String> labelCache = new HashMap<>();

            List<SyncClient.AppUse> topApps = new ArrayList<>();
            if (day.apps != null) {
                for (UsageDay.Item item : day.apps) {
                    if (item == null || item.pkg == null || item.pkg.trim().isEmpty()) {
                        continue;
                    }
                    if (topApps.size() >= MAX_TOP_APPS) {
                        break;
                    }
                    topApps.add(new SyncClient.AppUse(item.pkg.trim(),
                            labelOf(pm, labelCache, item.pkg, item.label), item.minutes));
                }
            }

            List<List<SyncClient.AppUse>> hourApps = new ArrayList<>(UsageDay.HOURS_OF_DAY);
            for (int hour = 0; hour < UsageDay.HOURS_OF_DAY; hour++) {
                List<SyncClient.AppUse> list = new ArrayList<>();
                List<UsageDay.Item> source = day.hourlyApps != null
                        && hour < day.hourlyApps.size() ? day.hourlyApps.get(hour) : null;
                if (source != null) {
                    for (UsageDay.Item item : source) {
                        if (item == null || item.pkg == null
                                || item.pkg.trim().isEmpty()) {
                            continue;
                        }
                        if (list.size() >= MAX_HOUR_APPS) {
                            break;
                        }
                        list.add(new SyncClient.AppUse(item.pkg.trim(),
                                labelOf(pm, labelCache, item.pkg, item.label),
                                item.minutes));
                    }
                }
                hourApps.add(list);
            }

            long[] hourly = new long[UsageDay.HOURS_OF_DAY];
            if (day.hourlyMinutes != null) {
                System.arraycopy(day.hourlyMinutes, 0, hourly, 0,
                        Math.min(day.hourlyMinutes.length, hourly.length));
            }
            return new SyncClient.Usage(day.totalMinutes, hourly, topApps, hourApps,
                    day.dataSource);
        } catch (Exception e) {
            Log.w(TAG, "应用使用情况读取失败，本次只同步步数", e);
            return null;
        }
    }

    /** 优先用 UsageDay 里已经解析好的显示名；小时桶可能没有，按包名补一次并缓存。 */
    private static String labelOf(PackageManager pm, Map<String, String> cache,
                                  String pkg, String provided) {
        if (provided != null && !provided.trim().isEmpty()) {
            return provided.trim();
        }
        String cached = cache.get(pkg);
        if (cached != null) {
            return cached;
        }
        String label = UsageStatsReader.labelOf(pm, pkg);
        if (label == null) {
            label = "";
        }
        cache.put(pkg, label);
        return label;
    }
}
