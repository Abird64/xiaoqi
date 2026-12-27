package com.xiaoqi.steps;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.os.Handler;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.xiaoqi.steps.core.UsageDay;

import java.util.Locale;
import java.util.concurrent.ExecutorService;

/**
 * 第 2 页：应用使用情况（当日单日版）。
 *
 * <p>结构：总时长 → 24 小时柱状图 → 使用排行（图标 + 名称 + 时长 + 进度条）。
 * 数据来自 {@link UsageStatsReader}，桌面与系统界面已在读取时排除。
 */
final class UsagePage {

    private static final long MIN_QUERY_GAP_MS = 60_000L;

    private final Activity activity;
    private final ExecutorService worker;
    private final Handler handler;
    private final ScrollView root;

    private TextView statePill;
    private TextView totalText;
    private TextView subText;
    private TextView chartEmpty;
    private TextView rankingEmpty;
    private TextView sourceText;
    private HourBarChartView chart;
    private LinearLayout rankingList;
    private Button actionButton;
    private long lastQueryAt;
    /** 最近一次渲染的数据，点柱子时按需取该小时的应用明细 */
    private UsageDay currentDay;

    UsagePage(Activity activity, ExecutorService worker, Handler handler) {
        this.activity = activity;
        this.worker = worker;
        this.handler = handler;
        this.root = build();
    }

    View view() {
        return root;
    }

    // ------------------------------------------------------------------
    // 构建
    // ------------------------------------------------------------------

    private ScrollView build() {
        ScrollView scroll = new ScrollView(activity);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Ui.BG);
        scroll.setClipToPadding(false);

        LinearLayout content = Ui.column(activity);
        int side = Ui.dp(activity, 20);
        content.setPadding(side, Ui.dp(activity, 18), side, Ui.dp(activity, 28));
        scroll.addView(content, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        content.addView(buildHeader(), margins(0, 0, 0, 14));

        // 总时长
        LinearLayout totalCard = Ui.card(activity);
        totalCard.addView(Ui.text(activity, "今日屏幕使用", 12, Ui.DIM,
                Typeface.BOLD, "sans-serif-medium"));
        totalText = Ui.text(activity, "—", 40, Ui.TEXT,
                Typeface.NORMAL, "sans-serif-light");
        totalText.setLetterSpacing(-0.02f);
        totalCard.addView(totalText, margins(0, 4, 0, 0));
        subText = Ui.text(activity, "截至 --:--", 12, Ui.DIM);
        totalCard.addView(subText, margins(0, 4, 0, 0));
        content.addView(totalCard);

        // 柱状图
        LinearLayout chartCard = Ui.card(activity);
        chartCard.addView(Ui.sectionTitle(activity, "每小时分布"));
        chartCard.addView(Ui.text(activity, "点任意一根柱子，看这个小时里各个应用的用时", 11, Ui.DIM_2),
                margins(0, 2, 0, 6));
        chart = new HourBarChartView(activity);
        chartCard.addView(chart, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(activity, 152)));
        chart.setOnHourClickListener(hour -> {
            chart.setSelectedHour(hour);
            showHourDetail(hour);
        });
        chartEmpty = Ui.text(activity, "", 11, Ui.DIM_2);
        chartCard.addView(chartEmpty, margins(0, 8, 0, 0));
        content.addView(chartCard);

        // 排行
        LinearLayout rankCard = Ui.card(activity);
        rankCard.addView(Ui.sectionTitle(activity, "使用排行"));
        rankingList = Ui.column(activity);
        rankCard.addView(rankingList);
        rankingEmpty = Ui.text(activity, "", 12, Ui.DIM_2);
        rankCard.addView(rankingEmpty, margins(0, 4, 0, 0));

        actionButton = Ui.secondaryButton(activity, "开启使用情况权限");
        actionButton.setOnClickListener(v -> {
            if (!Permissions.hasUsageAccess(activity)) {
                Permissions.openUsageAccessSettings(activity);
            } else {
                refresh(true);
            }
        });
        rankCard.addView(actionButton, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(activity, 44)));
        rankCard.addView(Ui.text(activity,
                "只统计今天；桌面与系统界面已排除，数字与系统「数字健康」会有几分钟差异。",
                11, Ui.DIM_2), margins(0, 10, 0, 0));
        sourceText = Ui.text(activity, "", 11, Ui.DIM_2);
        rankCard.addView(sourceText, margins(0, 4, 0, 0));
        content.addView(rankCard);
        return scroll;
    }

    private View buildHeader() {
        LinearLayout header = Ui.row(activity);
        LinearLayout titles = Ui.column(activity);
        TextView title = Ui.text(activity, "应用使用情况", 24, Ui.TEXT,
                Typeface.BOLD, "sans-serif-medium");
        titles.addView(title);
        titles.addView(Ui.text(activity, "今天用了多久，都花在哪儿", 12, Ui.DIM),
                margins(0, 5, 0, 0));
        header.addView(titles, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        statePill = Ui.pill(activity, "检查中", Ui.DIM, 0xFF232B35);
        header.addView(statePill);
        header.setGravity(Gravity.CENTER_VERTICAL);
        return header;
    }

    // ------------------------------------------------------------------
    // 数据
    // ------------------------------------------------------------------

    void refresh(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && lastQueryAt > 0L && now - lastQueryAt < MIN_QUERY_GAP_MS) {
            return;
        }
        lastQueryAt = now;
        if (!Permissions.hasUsageAccess(activity)) {
            render(UsageDay.noAccess(currentHour()));
            return;
        }
        worker.execute(() -> {
            final UsageDay day = UsageStatsReader.read(activity.getApplicationContext());
            handler.post(() -> {
                if (!activity.isFinishing()) {
                    render(day);
                }
            });
        });
    }

    private int currentHour() {
        return java.time.LocalTime.now(java.time.ZoneId.systemDefault()).getHour();
    }

    private void render(UsageDay day) {
        currentDay = day;
        chart.setSelectedHour(-1);
        rankingList.removeAllViews();
        chart.setData(day.hourlyMinutes, day.currentHour);
        subText.setText("截至 " + clockText());
        sourceText.setText("");

        if (day.state == UsageDay.STATE_NO_ACCESS) {
            setPill("未授权", Ui.AMBER, 0xFF2A2318);
            totalText.setText("不可用");
            totalText.setTextColor(Ui.AMBER);
            chartEmpty.setText("开启「使用情况访问权限」后，这里会显示每小时的使用分布。");
            chartEmpty.setVisibility(View.VISIBLE);
            rankingEmpty.setText("需要「使用情况访问权限」才能统计。点下面的按钮，在系统设置里给小栖打勾后回来即可。");
            rankingEmpty.setVisibility(View.VISIBLE);
            actionButton.setText("开启使用情况权限");
            return;
        }
        if (day.state == UsageDay.STATE_ERROR) {
            setPill("读取失败", Ui.RED, 0xFF2A1B1A);
            totalText.setText("—");
            totalText.setTextColor(Ui.RED);
            chartEmpty.setText("读取失败（" + day.message + "），可稍后刷新或重开一次权限。");
            chartEmpty.setVisibility(View.VISIBLE);
            rankingEmpty.setVisibility(View.GONE);
            actionButton.setText("刷新数据");
            return;
        }

        setPill("今日", Ui.GREEN, 0xFF1C2A1C);
        totalText.setText(day.totalMinutes > 0L ? durationText(day.totalMinutes) : "0 分钟");
        totalText.setTextColor(day.totalMinutes > 0L ? Ui.GREEN : Ui.DIM);
        sourceText.setText("daily".equals(day.dataSource)
                ? "统计来源：系统日桶（总时长与排行）"
                : "统计来源：事件流兜底（系统日桶对不上今天）");
        actionButton.setText("刷新数据");

        if (day.totalMinutes <= 0L) {
            chartEmpty.setText("今天还没有可统计的前台使用记录。");
            chartEmpty.setVisibility(View.VISIBLE);
        } else {
            chartEmpty.setVisibility(View.GONE);
        }

        if (day.apps.isEmpty()) {
            rankingEmpty.setText(day.totalMinutes > 0L
                    ? "合计 " + durationText(day.totalMinutes) + "，但没有单个应用超过 1 分钟。"
                    : "多打开几个应用，再回来刷新。");
            rankingEmpty.setVisibility(View.VISIBLE);
            return;
        }
        rankingEmpty.setVisibility(View.GONE);

        long max = day.apps.get(0).minutes;
        for (UsageDay.Item item : day.apps) {
            rankingList.addView(rankingRow(item, max));
        }
    }

    private View rankingRow(UsageDay.Item item, long maxMinutes) {
        LinearLayout column = Ui.column(activity);
        column.setPadding(0, Ui.dp(activity, 7), 0, 0);

        LinearLayout top = Ui.row(activity);
        ImageView icon = new ImageView(activity);
        int iconSize = Ui.dp(activity, 26);
        icon.setLayoutParams(new LinearLayout.LayoutParams(iconSize, iconSize));
        icon.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        Drawable drawable = iconOf(item.pkg);
        if (drawable != null) {
            icon.setImageDrawable(drawable);
        } else {
            icon.setBackground(Ui.rounded(0xFF2B3540, 8, activity));
        }
        top.addView(icon);

        TextView name = Ui.text(activity, item.label, 13, Ui.TEXT);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams nameParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        nameParams.leftMargin = Ui.dp(activity, 10);
        top.addView(name, nameParams);

        top.addView(Ui.text(activity, durationText(item.minutes), 12, Ui.DIM,
                Typeface.BOLD, "sans-serif-medium"));
        column.addView(top);

        float ratio = maxMinutes <= 0L ? 0f : Math.min(1f, item.minutes / (float) maxMinutes);
        ratio = Math.max(ratio, 0.03f);
        LinearLayout bar = Ui.row(activity);
        View fill = new View(activity);
        fill.setBackground(Ui.rounded(Ui.GREEN_DEEP, 99, activity));
        View rest = new View(activity);
        rest.setBackground(Ui.rounded(0xFF232C35, 99, activity));
        bar.addView(fill, new LinearLayout.LayoutParams(0, Ui.dp(activity, 4), ratio));
        bar.addView(rest, new LinearLayout.LayoutParams(0, Ui.dp(activity, 4), 1f - ratio));
        column.addView(bar, margins(0, 6, 0, 0));
        return column;
    }

    private Drawable iconOf(String pkg) {
        try {
            PackageManager pm = activity.getPackageManager();
            return pm.getApplicationIcon(pkg);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 点柱子弹出的「这一小时用了哪些应用」。
     *
     * <p>为什么用弹窗而不是新页面：用户明确说详情页先不做，这里只是「看一眼这根柱子是谁撑起来的」，
     * 弹窗看完即走，比多跳一层页面顺手。
     */
    private void showHourDetail(int hour) {
        UsageDay day = currentDay;
        if (day == null || day.state != UsageDay.STATE_OK) {
            return;
        }
        long minutes = (hour >= 0 && hour < day.hourlyMinutes.length)
                ? day.hourlyMinutes[hour] : 0L;
        java.util.List<UsageDay.Item> items = (hour >= 0 && hour < day.hourlyApps.size())
                ? day.hourlyApps.get(hour) : java.util.Collections.<UsageDay.Item>emptyList();

        int side = Ui.dp(activity, 18);
        LinearLayout card = Ui.column(activity);
        card.setPadding(side, Ui.dp(activity, 16), side, Ui.dp(activity, 4));

        LinearLayout head = Ui.row(activity);
        head.setGravity(Gravity.CENTER_VERTICAL);
        TextView range = Ui.text(activity, hourRange(hour), 12, Ui.DIM);
        head.addView(range, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        head.addView(Ui.text(activity, durationText(minutes), 17, Ui.GREEN,
                Typeface.BOLD, "sans-serif-medium"));
        card.addView(head);

        if (items.isEmpty()) {
            card.addView(Ui.text(activity, "这一小时没有记录到前台使用。", 12, Ui.DIM_2),
                    margins(0, 16, 0, 8));
        } else {
            for (UsageDay.Item item : items) {
                card.addView(hourDetailRow(item));
            }
        }

        new android.app.AlertDialog.Builder(activity)
                .setView(card)
                .setPositiveButton("关闭", null)
                .show();
    }

    private View hourDetailRow(UsageDay.Item item) {
        LinearLayout row = Ui.row(activity);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, Ui.dp(activity, 8), 0, 0);

        ImageView icon = new ImageView(activity);
        int size = Ui.dp(activity, 22);
        icon.setLayoutParams(new LinearLayout.LayoutParams(size, size));
        icon.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        Drawable drawable = iconOf(item.pkg);
        if (drawable != null) {
            icon.setImageDrawable(drawable);
        } else {
            icon.setBackground(Ui.rounded(0xFF2B3540, 7, activity));
        }
        row.addView(icon);

        String label = item.label;
        if (label == null || label.isEmpty()) {
            label = UsageStatsReader.labelOf(activity.getPackageManager(), item.pkg);
        }
        TextView name = Ui.text(activity, label, 13, Ui.TEXT);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams nameParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        nameParams.leftMargin = Ui.dp(activity, 10);
        row.addView(name, nameParams);

        row.addView(Ui.text(activity, item.minutes + " 分钟", 12, Ui.DIM,
                Typeface.BOLD, "sans-serif-medium"));
        return row;
    }

    private static String hourRange(int hour) {
        return hour + " 时 - " + (hour + 1) + " 时";
    }

    // ------------------------------------------------------------------
    // 小工具
    // ------------------------------------------------------------------

    private void setPill(String text, int foreground, int background) {
        statePill.setText(text);
        statePill.setTextColor(foreground);
        statePill.setBackground(Ui.rounded(background, 99, activity));
    }

    private LinearLayout.LayoutParams margins(int left, int top, int right, int bottom) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.setMargins(Ui.dp(activity, left), Ui.dp(activity, top),
                Ui.dp(activity, right), Ui.dp(activity, bottom));
        return params;
    }

    static String durationText(long minutes) {
        if (minutes <= 0L) {
            return "0 分钟";
        }
        if (minutes < 60L) {
            return minutes + " 分钟";
        }
        long hours = minutes / 60L;
        long rest = minutes % 60L;
        return rest == 0L ? hours + " 小时" : hours + " 小时 " + rest + " 分";
    }

    private static String clockText() {
        java.time.LocalTime now = java.time.LocalTime.now(java.time.ZoneId.systemDefault());
        return String.format(Locale.CHINA, "%02d:%02d", now.getHour(), now.getMinute());
    }
}
