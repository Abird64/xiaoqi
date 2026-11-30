package com.xiaoqi.steps;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

/**
 * 权限管理独立页。
 *
 * <p>「我的」页只留一个入口，具体的 5 项放在这里，原因：
 * 首页那种「一屏塞满、每行一个开关」的排法，权限越多越像设置清单，
 * 而权限是低频、需要解释的操作，单独一页可以说清「为什么要它」。
 *
 * <p>从系统设置页返回时 {@link #onResume()} 会重新读取状态，
 * 所以用户点完回来，状态立刻是新的，不用手动刷新。
 */
public final class PermissionsActivity extends Activity {

    /** 五项之和，用于「已授权 x / 5」 */
    private static final int TOTAL = 5;

    private LinearLayout permissionCard;
    private TextView summary;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Ui.systemBars(this);
        setContentView(buildUi());
        refresh();
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    // ------------------------------------------------------------------
    // UI
    // ------------------------------------------------------------------

    private View buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Ui.BG);
        scroll.setClipToPadding(false);

        LinearLayout root = Ui.column(this);
        int side = Ui.dp(this, 20);
        root.setPadding(side, Ui.dp(this, 16), side, Ui.dp(this, 30));
        scroll.addView(root, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        root.addView(buildHeader(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 16));

        LinearLayout card = Ui.card(this);
        card.addView(Ui.sectionTitle(this, "需要的能力"));
        summary = Ui.text(this, "已授权 — / " + TOTAL, 13, Ui.DIM,
                Typeface.BOLD, "sans-serif-medium");
        card.addView(summary, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 6));

        permissionCard = Ui.column(this);
        card.addView(permissionCard);
        root.addView(card);

        Button recheck = Ui.secondaryButton(this, "重新检测");
        recheck.setOnClickListener(v -> {
            refresh();
            Toast.makeText(this, "已重新读取权限状态", Toast.LENGTH_SHORT).show();
        });
        root.addView(recheck, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                Ui.dp(this, 46), 0, 4, 0, 0));

        root.addView(Ui.text(this,
                "点整行即可前往对应的系统开关。国产系统的名字不完全一样："
                        + "「使用情况访问」在部分机型叫「使用情况统计」或「有权查看使用情况的应用」；"
                        + "「电池优化」通常在「设置 → 电池 → 更多设置」里。",
                11, Ui.DIM_2),
                lp(ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, 0, 12, 0, 0));
        return scroll;
    }

    private View buildHeader() {
        LinearLayout header = Ui.row(this);
        TextView back = Ui.text(this, "‹", 34, Ui.TEXT,
                Typeface.NORMAL, "sans-serif-light");
        back.setGravity(Gravity.CENTER);
        back.setPadding(0, 0, Ui.dp(this, 14), Ui.dp(this, 2));
        back.setOnClickListener(v -> finish());
        back.setContentDescription("返回");
        header.addView(back);

        LinearLayout titles = Ui.column(this);
        titles.addView(Ui.text(this, "权限管理", 24, Ui.TEXT,
                Typeface.BOLD, "sans-serif-medium"));
        titles.addView(Ui.text(this, "缺哪项，哪项会变成琥珀色", 12, Ui.DIM),
                lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, 0, 4, 0, 0));
        header.addView(titles, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        return header;
    }

    // ------------------------------------------------------------------
    // 状态
    // ------------------------------------------------------------------

    /** 重新读取五项权限，重建列表（行数固定，重建成本可忽略）。 */
    private void refresh() {
        permissionCard.removeAllViews();
        int granted = 0;

        boolean notifications = Permissions.hasNotifications(this);
        if (notifications) {
            granted++;
        }
        addPermission("通知权限", "常驻通知与同步状态", notifications, () -> {
            if (Permissions.hasNotifications(this)) {
                Permissions.openAppNotificationSettings(this);
            } else {
                Permissions.requestNotifications(this);
            }
        });

        boolean activity = Permissions.hasActivityRecognition(this);
        if (activity) {
            granted++;
        }
        addPermission("身体活动（计步）", "读取计步传感器", activity, () -> {
            if (Permissions.hasActivityRecognition(this)) {
                Toast.makeText(this, "已授予", Toast.LENGTH_SHORT).show();
            } else {
                Permissions.requestStepPermissions(this);
            }
        });

        boolean camera = hasCamera(this);
        if (camera) {
            granted++;
        }
        addPermission("相机（扫码）", "扫电脑上的配对二维码", camera, () -> {
            if (hasCamera(this)) {
                Toast.makeText(this, "已授予", Toast.LENGTH_SHORT).show();
            } else {
                requestPermissions(new String[]{android.Manifest.permission.CAMERA},
                        Permissions.REQUEST_CAMERA);
            }
        });

        boolean battery = Permissions.isIgnoringBatteryOptimizations(this);
        if (battery) {
            granted++;
        }
        addPermission("电池优化白名单", "锁屏后不被系统清理", battery, () -> {
            if (Permissions.isIgnoringBatteryOptimizations(this)) {
                Toast.makeText(this, "已忽略电池优化", Toast.LENGTH_SHORT).show();
            } else {
                Permissions.requestIgnoreBatteryOptimizations(this);
            }
        });

        boolean usage = Permissions.hasUsageAccess(this);
        if (usage) {
            granted++;
        }
        addPermission("使用情况访问", "统计应用使用时长", usage, () -> {
            if (Permissions.hasUsageAccess(this)) {
                Toast.makeText(this, "已授予", Toast.LENGTH_SHORT).show();
            } else {
                Permissions.openUsageAccessSettings(this);
            }
        });

        summary.setText("已授权 " + granted + " / " + TOTAL);
        summary.setTextColor(granted == TOTAL ? Ui.GREEN : Ui.AMBER);
    }

    private void addPermission(String label, String desc, boolean granted, Runnable action) {
        LinearLayout row = Ui.row(this);
        row.setPadding(0, Ui.dp(this, 9), 0, Ui.dp(this, 9));
        row.setBackground(Ui.rounded(0x00000000, 10, this));

        LinearLayout texts = Ui.column(this);
        texts.addView(Ui.text(this, label, 13, Ui.TEXT));
        texts.addView(Ui.text(this, desc, 11, Ui.DIM_2),
                lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, 0, 3, 0, 0));
        row.addView(texts, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView state = Ui.text(this, granted ? "已授权" : "未授权",
                12, granted ? Ui.GREEN : Ui.AMBER, Typeface.BOLD, "sans-serif-medium");
        state.setGravity(Gravity.END);
        row.addView(state, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        row.setOnClickListener(v -> action.run());
        permissionCard.addView(row);
        permissionCard.addView(Ui.divider(this));
    }

    private static boolean hasCamera(Context context) {
        return context.checkSelfPermission(android.Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                           int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == Permissions.REQUEST_CAMERA) {
            refresh();
        }
    }

    private LinearLayout.LayoutParams lp(int width, int height,
                                        int left, int top, int right, int bottom) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(width, height);
        params.setMargins(Ui.dp(this, left), Ui.dp(this, top),
                Ui.dp(this, right), Ui.dp(this, bottom));
        return params;
    }

    /** 供「我的」页统计摘要用：当前已授权的数量。 */
    static int grantedCount(Activity activity) {
        int count = 0;
        if (Permissions.hasNotifications(activity)) {
            count++;
        }
        if (Permissions.hasActivityRecognition(activity)) {
            count++;
        }
        if (hasCamera(activity)) {
            count++;
        }
        if (Permissions.isIgnoringBatteryOptimizations(activity)) {
            count++;
        }
        if (Permissions.hasUsageAccess(activity)) {
            count++;
        }
        return count;
    }

    /** 供外部跳转用。 */
    static Intent intent(Activity activity) {
        return new Intent(activity, PermissionsActivity.class);
    }
}
