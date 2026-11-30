package com.xiaoqi.steps;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * 第 3 页：我的。
 *
 * <p>按「两页都可能用到的东西放这里、只有步数用的留在步数设置」的分类原则，
 * 这里只放三类：
 * <ol>
 *   <li>权限管理入口（只显示「已授权 x / 5」，5 项明细与跳转在 {@link PermissionsActivity}）；</li>
 *   <li>同步设置入口（连接地址 / 节奏在 {@link SettingsActivity} 里维护）；</li>
 *   <li>关于（设备标识、版本）。</li>
 * </ol>
 * 演示步数、每日目标这类只服务步数的，留在步数页的「设置」里。
 */
final class ProfilePage {

    private final Activity activity;
    private final ScrollView root;
    private TextView permissionSummary;
    private TextView baseSummary;
    private TextView rhythmSummary;
    private TextView deviceText;
    private TextView versionText;

    ProfilePage(Activity activity) {
        this.activity = activity;
        this.root = build();
    }

    View view() {
        return root;
    }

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

        content.addView(buildHeader(), margins(0, 0, 0, 16));

        // 权限管理：这里只留入口，5 项明细在 PermissionsActivity
        LinearLayout permCard = Ui.card(activity);
        permCard.addView(Ui.sectionTitle(activity, "权限管理"));
        permissionSummary = Ui.text(activity, "已授权 — / 5", 13, Ui.DIM,
                Typeface.BOLD, "sans-serif-medium");
        permCard.addView(permissionSummary, margins(0, 0, 0, 10));

        Button openPermissions = Ui.secondaryButton(activity, "管理权限");
        openPermissions.setOnClickListener(v ->
                activity.startActivity(PermissionsActivity.intent(activity)));
        permCard.addView(openPermissions, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(activity, 44)));
        permCard.addView(Ui.text(activity,
                "通知、计步、相机、电池优化、使用情况访问，5 项都在权限管理页里逐个开关。",
                11, Ui.DIM_2), margins(0, 10, 0, 0));
        content.addView(permCard);

        // 同步
        LinearLayout syncCard = Ui.card(activity);
        syncCard.addView(Ui.sectionTitle(activity, "同步到小栖"));
        baseSummary = addRow(syncCard, "后端地址");
        baseSummary.setTextSize(11);
        rhythmSummary = addRow(syncCard, "同步节奏");

        Button openSettings = Ui.secondaryButton(activity, "打开同步设置");
        openSettings.setOnClickListener(v ->
                activity.startActivity(new Intent(activity, SettingsActivity.class)));
        syncCard.addView(openSettings, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(activity, 44)));
        syncCard.addView(Ui.text(activity,
                "连接地址、配对令牌、自动同步间隔、开机自启，都在同步设置页里。",
                11, Ui.DIM_2), margins(0, 10, 0, 0));
        content.addView(syncCard);

        // 关于
        LinearLayout aboutCard = Ui.card(activity);
        aboutCard.addView(Ui.sectionTitle(activity, "关于"));
        deviceText = addRow(aboutCard, "设备标识");
        deviceText.setTextSize(11);
        versionText = addRow(aboutCard, "版本");
        aboutCard.addView(Ui.text(activity,
                "小栖 · 步数同步\n数据只在局域网内传输；应用使用情况目前仅在本机展示。",
                11, Ui.DIM_2), margins(0, 10, 0, 0));
        content.addView(aboutCard);
        return scroll;
    }

    private View buildHeader() {
        LinearLayout header = Ui.row(activity);
        LinearLayout titles = Ui.column(activity);
        TextView title = Ui.text(activity, "我的", 24, Ui.TEXT,
                Typeface.BOLD, "sans-serif-medium");
        titles.addView(title);
        titles.addView(Ui.text(activity, "权限、同步与设备信息", 12, Ui.DIM),
                margins(0, 5, 0, 0));
        header.addView(titles, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        header.setGravity(Gravity.CENTER_VERTICAL);
        return header;
    }

    /** 重新计算权限摘要与同步摘要。 */
    void refresh() {
        AppConfig cfg = new AppConfig(activity);
        int granted = PermissionsActivity.grantedCount(activity);
        permissionSummary.setText("已授权 " + granted + " / 5");
        permissionSummary.setTextColor(granted == 5 ? Ui.GREEN : Ui.AMBER);

        boolean configured = cfg.isConfigured();
        baseSummary.setText(configured ? cfg.normalizedBaseUrl() : "未配置");
        baseSummary.setTextColor(configured ? Ui.TEXT : Ui.AMBER);
        rhythmSummary.setText(cfg.autoSync()
                ? "每 " + intervalLabel(cfg.syncIntervalSec()) + "自动同步"
                : "仅手动同步");
        deviceText.setText(cfg.deviceId());
        versionText.setText(versionName());
    }

    private TextView addRow(LinearLayout card, String label) {
        LinearLayout row = Ui.rowItem(activity, label, "—");
        card.addView(row);
        return (TextView) row.getChildAt(1);
    }

    private LinearLayout.LayoutParams margins(int left, int top, int right, int bottom) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.setMargins(Ui.dp(activity, left), Ui.dp(activity, top),
                Ui.dp(activity, right), Ui.dp(activity, bottom));
        return params;
    }

    private String intervalLabel(int seconds) {
        if (seconds < 3600) {
            return (seconds / 60) + " 分钟";
        }
        return String.format(java.util.Locale.CHINA, "%.1f 小时", seconds / 3600f);
    }

    private String versionName() {
        try {
            return "v" + activity.getPackageManager()
                    .getPackageInfo(activity.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "v1.1.0";
        }
    }
}
