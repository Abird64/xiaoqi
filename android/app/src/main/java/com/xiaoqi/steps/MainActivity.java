package com.xiaoqi.steps;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextPaint;
import android.text.style.ForegroundColorSpan;
import android.text.style.MetricAffectingSpan;
import android.text.style.RelativeSizeSpan;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.xiaoqi.steps.core.PairPayload;
import com.xiaoqi.steps.core.SyncResult;

import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 主页：今日步数、同步状态、权限与后台运行入口。
 */
public final class MainActivity extends Activity {

    private static final int BANNER_NONE = 0;
    private static final int BANNER_PERMISSION = 1;
    private static final int BANNER_CONFIG = 2;
    private static final int BANNER_START = 3;
    private static final int BANNER_NOTIFICATION = 4;
    /** 首页右上角扫码入口的请求码 */
    private static final int REQUEST_SCAN = 1001;
    /** 大数字字号上下限：先按 58sp 排，放不下再逐级缩小，保证位数再多也完整 */
    private static final float NUMBER_MAX_SP = 58f;
    private static final float NUMBER_MIN_SP = 24f;
    /** 数字的可用宽度（dp），约等于圆环内径，留出左右呼吸空间 */
    private static final int NUMBER_AVAILABLE_DP = 200;

    private AppConfig cfg;
    private StepRepository repository;
    private ExecutorService worker;
    private Handler handler;
    private BroadcastReceiver receiver;
    private boolean receiverRegistered;
    private boolean firstRefresh = true;
    private int bannerType = BANNER_NONE;
    /** 深链里的配对信息：先暂存，等用户确认后才落盘。 */
    private PairPayload pendingPair;
    private boolean pairDialogShowing;

    private RingView ring;
    private TextView stepNumber;
    private TextView goalLine;
    private TextView servicePill;
    private TextView syncPill;
    private TextView syncLine;
    private TextView statGoal;
    private TextView statProgress;
    private TextView statSensor;
    private TextView statService;
    private TextView statBase;
    private TextView statLast;
    private TextView statResult;
    private TextView statDevice;
    private TextView statPermission;
    private TextView statNotification;
    private TextView statBattery;

    // ---- 底部标签栏与三个页面 ----
    private static final int PAGE_STEPS = 0;
    private static final int PAGE_USAGE = 1;
    private static final int PAGE_PROFILE = 2;

    private FrameLayout pageHost;
    private View stepsPageView;
    private UsagePage usagePage;
    private ProfilePage profilePage;
    private ImageView tabStepsIcon;
    private ImageView tabUsageIcon;
    private ImageView tabProfileIcon;
    private TextView tabStepsLabel;
    private TextView tabUsageLabel;
    private TextView tabProfileLabel;
    private int currentPage = PAGE_STEPS;

    private LinearLayout banner;
    private TextView bannerTitle;
    private TextView bannerText;
    private Button bannerAction;
    private Button syncButton;
    private Button permissionButton;
    private Button batteryButton;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            refresh(false);
            handler.postDelayed(this, 30_000L);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Ui.systemBars(this);
        cfg = new AppConfig(this);
        repository = StepRepository.get(this);
        worker = Executors.newSingleThreadExecutor();
        handler = new Handler(Looper.getMainLooper());
        handleDeepLink(getIntent());
        setContentView(buildShell());
        refresh(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        registerReceiver();
        refresh(firstRefresh);
        firstRefresh = false;
        // 从系统设置页回来时 onResume 会再走一次：当前页强制重查，
        // 尤其是刚在「我的」页给「使用情况访问」打完勾，切回使用情况页就能看到数据。
        if (currentPage == PAGE_USAGE) {
            usagePage.refresh(true);
        } else if (currentPage == PAGE_PROFILE) {
            profilePage.refresh();
        }
        startIfNeeded();
        requestSyncIfStale();
        handler.removeCallbacks(ticker);
        handler.postDelayed(ticker, 30_000L);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(ticker);
        unregisterReceiver();
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleDeepLink(intent);
        refresh(false);
        startIfNeeded();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                           int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == Permissions.REQUEST_STEP
                || requestCode == Permissions.REQUEST_NOTIFICATIONS) {
            if (Permissions.hasActivityRecognition(this)) {
                startStepService();
            }
            refresh(false);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_SCAN || data == null) {
            return;
        }
        if (resultCode != RESULT_OK) {
            String error = data.getStringExtra(ScanActivity.EXTRA_ERROR);
            if (error != null && !error.isEmpty()) {
                Toast.makeText(this, error, Toast.LENGTH_LONG).show();
            }
            return;
        }
        String base = data.getStringExtra(ScanActivity.EXTRA_BASE);
        String token = data.getStringExtra(ScanActivity.EXTRA_TOKEN);
        if (base == null || token == null || base.isEmpty() || token.isEmpty()) {
            return;
        }
        cfg.saveConnection(base, token);
        if (cfg.isConfigured()) {
            cfg.setServiceRequested(true);
        }
        Toast.makeText(this, "已扫入：" + base, Toast.LENGTH_SHORT).show();
        refresh(true);
        startIfNeeded();
    }

    // ------------------------------------------------------------------
    // UI
    // ------------------------------------------------------------------

    /**
     * 外壳：上面是页面区（占满剩余高度），下面是固定标签栏。
     *
     * <p>三页都塞在同一个 FrameLayout 里，用 Visibility 切换，不重建 Activity
     * ——这样切页不会丢状态，后台的 StepService 也完全不受影响。
     */
    private View buildShell() {
        LinearLayout shell = Ui.column(this);
        shell.setBackgroundColor(Ui.BG);

        pageHost = new FrameLayout(this);
        shell.addView(pageHost, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        stepsPageView = buildStepsPage();
        usagePage = new UsagePage(this, worker, handler);
        profilePage = new ProfilePage(this);
        pageHost.addView(stepsPageView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        pageHost.addView(usagePage.view(), new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        pageHost.addView(profilePage.view(), new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        shell.addView(buildBottomBar(), new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 62)));

        showPage(PAGE_STEPS);
        return shell;
    }

    /** 第 1 页：步数（原来的首页内容整块搬过来）。 */
    private View buildStepsPage() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Ui.BG);
        scroll.setClipToPadding(false);
        scroll.addView(buildContent(),
                new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT));
        return scroll;
    }

    private View buildBottomBar() {
        LinearLayout bar = Ui.row(this);
        bar.setBackground(Ui.rounded(0xFF121820, 0, this));
        bar.setPadding(Ui.dp(this, 4), Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 8));

        Tab steps = addTab(bar, R.drawable.ic_tab_steps, "步数", PAGE_STEPS);
        Tab usage = addTab(bar, R.drawable.ic_tab_usage, "使用情况", PAGE_USAGE);
        Tab profile = addTab(bar, R.drawable.ic_tab_profile, "我的", PAGE_PROFILE);

        tabStepsIcon = steps.icon;
        tabStepsLabel = steps.label;
        tabUsageIcon = usage.icon;
        tabUsageLabel = usage.label;
        tabProfileIcon = profile.icon;
        tabProfileLabel = profile.label;
        return bar;
    }

    private Tab addTab(LinearLayout bar, int iconRes, String label, int page) {
        LinearLayout tab = Ui.column(this);
        tab.setGravity(Gravity.CENTER);
        tab.setPadding(0, Ui.dp(this, 4), 0, Ui.dp(this, 4));

        ImageView icon = new ImageView(this);
        icon.setImageResource(iconRes);
        icon.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(this, 22), Ui.dp(this, 22)));
        tab.addView(icon);

        TextView text = Ui.text(this, label, 11, Ui.DIM_2,
                Typeface.BOLD, "sans-serif-medium");
        text.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        textParams.topMargin = Ui.dp(this, 3);
        tab.addView(text, textParams);

        tab.setOnClickListener(v -> showPage(page));
        bar.addView(tab, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));
        return new Tab(icon, text);
    }

    private void showPage(int page) {
        currentPage = page;
        stepsPageView.setVisibility(page == PAGE_STEPS ? View.VISIBLE : View.GONE);
        usagePage.view().setVisibility(page == PAGE_USAGE ? View.VISIBLE : View.GONE);
        profilePage.view().setVisibility(page == PAGE_PROFILE ? View.VISIBLE : View.GONE);

        tintTab(tabStepsIcon, tabStepsLabel, page == PAGE_STEPS);
        tintTab(tabUsageIcon, tabUsageLabel, page == PAGE_USAGE);
        tintTab(tabProfileIcon, tabProfileLabel, page == PAGE_PROFILE);

        if (page == PAGE_USAGE) {
            usagePage.refresh(false);
        } else if (page == PAGE_PROFILE) {
            profilePage.refresh();
        }
    }

    private void tintTab(ImageView icon, TextView label, boolean selected) {
        int color = selected ? Ui.GREEN : Ui.DIM_2;
        icon.setColorFilter(color);
        label.setTextColor(color);
    }

    private static final class Tab {
        final ImageView icon;
        final TextView label;

        Tab(ImageView icon, TextView label) {
            this.icon = icon;
            this.label = label;
        }
    }

    private View buildContent() {
        LinearLayout root = Ui.column(this);
        int side = Ui.dp(this, 20);
        root.setPadding(side, Ui.dp(this, 18), side, Ui.dp(this, 30));

        root.addView(buildHeader(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 18));
        root.addView(buildHero(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 14));
        root.addView(buildActions(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 16));
        root.addView(buildBanner(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 16));
        root.addView(buildOverview(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 14));
        root.addView(buildSyncCard(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 14));
        root.addView(buildRuntimeCard(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 0));
        root.addView(buildFooter(), lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));
        return root;
    }

    private View buildHeader() {
        LinearLayout header = Ui.row(this);
        LinearLayout titles = Ui.column(this);

        TextView title = Ui.text(this, "小栖 · 步数", 26, Ui.TEXT,
                Typeface.BOLD, "sans-serif-medium");
        title.setLetterSpacing(0.01f);
        titles.addView(title);

        TextView sub = Ui.text(this, "把今天的脚步，带进房间", 13, Ui.DIM);
        titles.addView(sub, lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 5, 0, 0));

        header.addView(titles, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        servicePill = Ui.pill(this, "检查中", Ui.DIM, 0xFF232B35);
        header.addView(servicePill);

        // 右上角扫码入口：扫电脑上的配对码，自动写入地址 + 令牌
        ScanIconView scanIcon = new ScanIconView(this);
        scanIcon.setOnClickListener(v -> openScanner());
        LinearLayout.LayoutParams scanLp = new LinearLayout.LayoutParams(
                Ui.dp(this, 42), Ui.dp(this, 42));
        scanLp.leftMargin = Ui.dp(this, 10);
        header.addView(scanIcon, scanLp);
        header.setGravity(Gravity.CENTER_VERTICAL);
        return header;
    }

    private void openScanner() {
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            Toast.makeText(this, "这台设备没有相机，请在设置页手动填写", Toast.LENGTH_SHORT).show();
            startActivity(new Intent(this, SettingsActivity.class));
            return;
        }
        startActivityForResult(new Intent(this, ScanActivity.class), REQUEST_SCAN);
    }

    private View buildHero() {
        LinearLayout hero = Ui.column(this);
        hero.setGravity(Gravity.CENTER_HORIZONTAL);
        hero.setPadding(Ui.dp(this, 12), Ui.dp(this, 16),
                Ui.dp(this, 12), Ui.dp(this, 18));
        android.graphics.drawable.GradientDrawable background =
                Ui.gradient(0xFF1E2A34, 0xFF141A21, 30, this);
        background.setStroke(Ui.dp(this, 1), 0xFF2B3946);
        hero.setBackground(background);

        FrameLayout ringBox = new FrameLayout(this);
        ringBox.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 292)));

        ring = new RingView(this);
        FrameLayout.LayoutParams ringParams = new FrameLayout.LayoutParams(
                Ui.dp(this, 260), Ui.dp(this, 260), Gravity.CENTER);
        ringBox.addView(ring, ringParams);

        LinearLayout center = Ui.column(this);
        center.setGravity(Gravity.CENTER_HORIZONTAL);
        center.setClipChildren(false);

        TextView label = Ui.text(this, "今日步数", 12, Ui.DIM,
                Typeface.BOLD, "sans-serif-medium");
        label.setLetterSpacing(0.18f);
        label.setGravity(Gravity.CENTER);
        // 竖向 LinearLayout 的默认子布局宽度是 MATCH_PARENT，会把这行字拉到整列宽
        // 并左对齐（压到圆环左侧）。必须显式给 WRAP_CONTENT 才会居中。
        center.addView(label, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        // 数字与单位放进同一个 TextView：整段一起测量、一起缩放、一起居中，
        // 单行显示，字号在 fitStepNumber() 里按可用宽度自适应，任何位数都不会被裁掉。
        stepNumber = Ui.bigNumber(this, "0");
        stepNumber.setSingleLine(true);
        stepNumber.setGravity(Gravity.CENTER);
        stepNumber.setIncludeFontPadding(false);
        stepNumber.setLineSpacing(0f, 1f);
        center.addView(stepNumber, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        goalLine = Ui.text(this, "目标 8000 步 · 0%", 12, Ui.DIM);
        goalLine.setGravity(Gravity.CENTER);
        center.addView(goalLine, lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 4, 0, 0));

        FrameLayout.LayoutParams centerParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        centerParams.leftMargin = Ui.dp(this, 26);
        centerParams.rightMargin = Ui.dp(this, 26);
        ringBox.addView(center, centerParams);
        ringBox.setClipChildren(false);
        hero.addView(ringBox);

        syncPill = Ui.pill(this, "● 待配置", Ui.AMBER, 0xFF2A2318);
        hero.addView(syncPill, lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 0, 0, 0));

        syncLine = Ui.text(this, "尚未配置电脑地址与令牌", 12, Ui.DIM);
        syncLine.setGravity(Gravity.CENTER);
        hero.addView(syncLine, lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 6, 0, 0));
        return hero;
    }

    private View buildActions() {
        LinearLayout actions = Ui.row(this);
        syncButton = Ui.primaryButton(this, "立即同步");
        Button settingsButton = Ui.secondaryButton(this, "设置");
        actions.addView(syncButton, new LinearLayout.LayoutParams(
                0, Ui.dp(this, 52), 1f));
        LinearLayout.LayoutParams settingsParams = new LinearLayout.LayoutParams(
                0, Ui.dp(this, 52), 1f);
        settingsParams.leftMargin = Ui.dp(this, 10);
        actions.addView(settingsButton, settingsParams);

        syncButton.setOnClickListener(v -> onSyncClicked());
        settingsButton.setOnClickListener(v ->
                startActivity(new Intent(this, SettingsActivity.class)));
        return actions;
    }

    private View buildBanner() {
        banner = Ui.column(this);
        banner.setPadding(Ui.dp(this, 16), Ui.dp(this, 14),
                Ui.dp(this, 16), Ui.dp(this, 14));
        banner.setBackground(Ui.stroked(0xFF211C15, 0xFF4A3A22, 20, this));
        banner.setVisibility(View.GONE);

        bannerTitle = Ui.text(this, "", 14, Ui.AMBER,
                Typeface.BOLD, "sans-serif-medium");
        banner.addView(bannerTitle);
        bannerText = Ui.text(this, "", 12, Ui.DIM);
        banner.addView(bannerText, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 5, 0, 0));

        bannerAction = Ui.secondaryButton(this, "去处理");
        bannerAction.setTextColor(Ui.AMBER);
        bannerAction.setOnClickListener(v -> onBannerAction());
        LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, Ui.dp(this, 46));
        actionParams.topMargin = Ui.dp(this, 10);
        banner.addView(bannerAction, actionParams);
        return banner;
    }

    private View buildOverview() {
        LinearLayout card = Ui.card(this);
        card.addView(Ui.sectionTitle(this, "今日概览"));
        statGoal = addRow(card, "今日目标");
        statProgress = addRow(card, "完成度");
        statSensor = addRow(card, "计步方式");
        statService = addRow(card, "后台服务");
        return card;
    }

    private View buildSyncCard() {
        LinearLayout card = Ui.card(this);
        card.addView(Ui.sectionTitle(this, "同步到小栖"));
        statBase = addRow(card, "电脑地址");
        statBase.setTextSize(11);
        statLast = addRow(card, "上次同步");
        statResult = addRow(card, "同步结果");
        statDevice = addRow(card, "设备标识");
        statDevice.setTextSize(11);
        return card;
    }

    private View buildRuntimeCard() {
        LinearLayout card = Ui.card(this);
        card.addView(Ui.sectionTitle(this, "运行状态"));
        statPermission = addRow(card, "身体活动权限");
        statNotification = addRow(card, "通知权限");
        statBattery = addRow(card, "电池优化");

        LinearLayout buttons = Ui.row(this);
        permissionButton = Ui.secondaryButton(this, "权限设置");
        batteryButton = Ui.secondaryButton(this, "电池优化");
        buttons.addView(permissionButton, new LinearLayout.LayoutParams(
                0, Ui.dp(this, 44), 1f));
        LinearLayout.LayoutParams batteryParams = new LinearLayout.LayoutParams(
                0, Ui.dp(this, 44), 1f);
        batteryParams.leftMargin = Ui.dp(this, 10);
        buttons.addView(batteryButton, batteryParams);
        card.addView(buttons, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 10, 0, 0));

        TextView tip = Ui.text(this,
                "部分国产系统还需要在系统设置里允许“自启动 / 后台运行”，否则锁屏后可能被清理。",
                11, Ui.DIM_2);
        card.addView(tip, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0, 10, 0, 0));

        permissionButton.setOnClickListener(v -> {
            if (!Permissions.hasActivityRecognition(this)) {
                Permissions.requestStepPermissions(this);
            } else if (!Permissions.hasNotifications(this)) {
                Permissions.requestNotifications(this);
            } else {
                Toast.makeText(this, "计步与通知权限已齐全", Toast.LENGTH_SHORT).show();
            }
        });
        batteryButton.setOnClickListener(v -> {
            if (Permissions.isIgnoringBatteryOptimizations(this)) {
                Toast.makeText(this, "已忽略电池优化", Toast.LENGTH_SHORT).show();
            } else {
                Permissions.requestIgnoreBatteryOptimizations(this);
            }
        });
        return card;
    }

    private View buildFooter() {
        String version = versionName();
        TextView footer = Ui.text(this,
                "小栖 · 步数同步 " + version
                        + "\nPOST /api/ingest/health · source=android-app"
                        + "\n数据只在局域网内传输",
                11, Ui.DIM_2);
        footer.setGravity(Gravity.CENTER);
        footer.setLineSpacing(Ui.dp(this, 3), 1f);
        return footer;
    }

    private TextView addRow(LinearLayout card, String label) {
        LinearLayout row = Ui.rowItem(this, label, "—");
        card.addView(row);
        return (TextView) row.getChildAt(1);
    }

    private LinearLayout.LayoutParams lp(int width, int height,
                                         int left, int top, int right, int bottom) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(width, height);
        params.setMargins(Ui.dp(this, left), Ui.dp(this, top),
                Ui.dp(this, right), Ui.dp(this, bottom));
        return params;
    }

    /** 数字 + 小一号的“步”，作为一整段文字排版，保证一起缩放、一起居中。 */
    private CharSequence stepText(String digits) {
        SpannableStringBuilder sb = new SpannableStringBuilder(digits);
        int start = sb.length();
        sb.append(" 步");
        sb.setSpan(new RelativeSizeSpan(0.30f), start, sb.length(),
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        sb.setSpan(new ForegroundColorSpan(Ui.DIM), start, sb.length(),
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        // 单位整段抬高，贴住数字底部，而不是与大数字共用基线往下掉
        sb.setSpan(new BaselineShiftSpan(Ui.dp(this, 7)), start, sb.length(),
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return sb;
    }

    /** 只改基线、不改字号/宽度的 span。 */
    private static final class BaselineShiftSpan extends MetricAffectingSpan {
        private final float shiftPx;

        BaselineShiftSpan(float shiftPx) {
            this.shiftPx = shiftPx;
        }

        @Override
        public void updateDrawState(TextPaint paint) {
            paint.baselineShift += (int) shiftPx;
        }

        @Override
        public void updateMeasureState(TextPaint paint) {
            paint.baselineShift += (int) shiftPx;
        }
    }

    /** 按可用宽度自适应字号：位数变多时缩小字号而不是裁掉数字。 */
    private void fitStepNumber(String digits) {
        CharSequence text = stepText(digits);
        int available = Ui.dp(this, NUMBER_AVAILABLE_DP);
        float scaledDensity = getResources().getDisplayMetrics().scaledDensity;
        TextPaint paint = new TextPaint(stepNumber.getPaint());
        float size = NUMBER_MAX_SP;
        paint.setTextSize(size * scaledDensity);
        while (size > NUMBER_MIN_SP
                && paint.measureText(text, 0, text.length()) > available) {
            size -= 1f;
            paint.setTextSize(size * scaledDensity);
        }
        stepNumber.setTextSize(size);
        stepNumber.setText(text);
    }

    // ------------------------------------------------------------------
    // 状态刷新
    // ------------------------------------------------------------------

    private void refresh(boolean animate) {
        cfg = new AppConfig(this);
        long steps = repository.todaySteps();
        int goal = cfg.goalSteps();
        int percent = Format.ringPercent(steps, goal);

        ring.setProgress(percent / 100f, animate);
        ring.setContentDescription("今日 " + steps + " 步，目标 " + goal + " 步");
        fitStepNumber(Format.steps(steps));
        goalLine.setText("目标 " + Format.steps(goal) + " 步 · " + Format.percent(steps, goal));

        boolean permission = Permissions.hasActivityRecognition(this);
        boolean notifications = Permissions.hasNotifications(this);
        boolean configured = cfg.isConfigured();
        boolean running = StepService.isRunning();
        boolean battery = Permissions.isIgnoringBatteryOptimizations(this);

        if (!permission) {
            setPill(servicePill, "未授权", Ui.AMBER, 0xFF2A2318);
        } else if (!running) {
            setPill(servicePill, "未启动", Ui.DIM, 0xFF232B35);
        } else if (cfg.sensorKind() == AppConfig.SENSOR_NONE) {
            setPill(servicePill, "无传感器", Ui.RED, 0xFF2A1B1A);
        } else {
            setPill(servicePill, "计步中", Ui.GREEN, 0xFF1C2A1C);
        }

        String syncState = Format.syncState(cfg);
        if ("已同步".equals(syncState)) {
            setPill(syncPill, "● 已同步", Ui.GREEN, 0xFF1C2A1C);
        } else if ("同步失败".equals(syncState)) {
            setPill(syncPill, "● 同步失败", Ui.RED, 0xFF2A1B1A);
        } else if ("待配置".equals(syncState)) {
            setPill(syncPill, "● 待配置", Ui.AMBER, 0xFF2A2318);
        } else {
            setPill(syncPill, "● 待同步", Ui.AMBER, 0xFF2A2318);
        }
        syncLine.setText(Format.syncLine(cfg));

        statGoal.setText(Format.steps(goal) + " 步");
        long remain = Math.max(0L, goal - steps);
        statProgress.setText(Format.percent(steps, goal)
                + (remain > 0 ? " · 还差 " + Format.steps(remain) + " 步" : " · 已达成"));
        statProgress.setTextColor(remain > 0 ? Ui.TEXT : Ui.GREEN);

        if (!running) {
            statSensor.setText("服务未启动");
        } else if (cfg.sensorAvailable()) {
            statSensor.setText(cfg.sensorKind() == AppConfig.SENSOR_DETECTOR
                    ? "步数检测器（降级）" : "硬件计步器");
        } else {
            statSensor.setText("未检测到");
        }
        statService.setText(running
                ? "运行中 · 每 " + intervalLabel(cfg.syncIntervalSec()) + "同步"
                : "未启动");

        statBase.setText(configured ? cfg.normalizedBaseUrl() : "未配置");
        statBase.setTextColor(configured ? Ui.TEXT : Ui.AMBER);
        if (cfg.lastSyncAt() > 0L) {
            statLast.setText(Format.time(cfg.lastSyncAt()) + " · "
                    + Format.age(System.currentTimeMillis() - cfg.lastSyncAt()));
        } else {
            statLast.setText("—");
        }
        if (cfg.lastAttemptAt() <= 0L) {
            statResult.setText("尚未同步");
            statResult.setTextColor(Ui.DIM);
        } else {
            statResult.setText(cfg.lastSyncMessage());
            statResult.setTextColor(cfg.lastSyncOk() ? Ui.GREEN : Ui.RED);
        }
        statDevice.setText(cfg.deviceId());

        statPermission.setText(permission ? "已授权" : "未授权");
        statPermission.setTextColor(permission ? Ui.GREEN : Ui.AMBER);
        statNotification.setText(notifications ? "已授权" : "未授权");
        statNotification.setTextColor(notifications ? Ui.GREEN : Ui.AMBER);
        statBattery.setText(battery ? "已忽略（推荐）" : "受系统限制");
        statBattery.setTextColor(battery ? Ui.GREEN : Ui.AMBER);

        updateBanner(permission, configured, running, notifications);
    }

    private void updateBanner(boolean permission, boolean configured,
                             boolean running, boolean notifications) {
        if (!permission) {
            showBanner(BANNER_PERMISSION, "还差一步：允许“身体活动”",
                    "Android 10 起，读取计步传感器需要该权限；授予后后台计步才能开始。",
                    "授予权限");
        } else if (!configured) {
            showBanner(BANNER_CONFIG, "连接你的电脑",
                    "在电脑上启动小栖后端，把控制台里的地址与配对令牌填进来（手机与电脑需同一 Wi-Fi）。",
                    "去配置");
        } else if (!running) {
            showBanner(BANNER_START, "后台计步还没有启动",
                    "启动后锁屏也会继续记录，零点自动开新的一天。建议同时允许忽略电池优化。",
                    "启动计步");
        } else if (!notifications) {
            showBanner(BANNER_NOTIFICATION, "通知权限被关闭",
                    "前台服务仍在计步，但常驻通知与同步状态会被系统隐藏。",
                    "去开启");
        } else {
            bannerType = BANNER_NONE;
            banner.setVisibility(View.GONE);
        }
    }

    private void showBanner(int type, String title, String text, String action) {
        bannerType = type;
        bannerTitle.setText(title);
        bannerText.setText(text);
        bannerAction.setText(action);
        banner.setVisibility(View.VISIBLE);
    }

    private void onBannerAction() {
        switch (bannerType) {
            case BANNER_PERMISSION:
                Permissions.requestStepPermissions(this);
                break;
            case BANNER_CONFIG:
                startActivity(new Intent(this, SettingsActivity.class));
                break;
            case BANNER_START:
                startStepService();
                break;
            case BANNER_NOTIFICATION:
                Permissions.requestNotifications(this);
                break;
            default:
                break;
        }
    }

    private void setPill(TextView view, String text, int foreground, int background) {
        view.setText(text);
        view.setTextColor(foreground);
        view.setBackground(Ui.rounded(background, 99, this));
    }

    private String intervalLabel(int seconds) {
        if (seconds < 3600) {
            return (seconds / 60) + " 分钟";
        }
        return String.format(Locale.CHINA, "%.1f 小时", seconds / 3600f);
    }

    // ------------------------------------------------------------------
    // 动作
    // ------------------------------------------------------------------

    private void onSyncClicked() {
        if (!Permissions.hasActivityRecognition(this)) {
            Permissions.requestStepPermissions(this);
            return;
        }
        cfg = new AppConfig(this);
        if (!cfg.isConfigured()) {
            startActivity(new Intent(this, SettingsActivity.class));
            return;
        }
        syncButton.setEnabled(false);
        syncButton.setText("同步中…");
        worker.execute(() -> {
            SyncResult result = SyncRunner.syncNow(this, true);
            runOnUiThread(() -> {
                syncButton.setEnabled(true);
                syncButton.setText("立即同步");
                refresh(false);
                Toast.makeText(this, result.message, Toast.LENGTH_SHORT).show();
            });
        });
    }

    private void startIfNeeded() {
        if (!cfg.serviceRequested() || !Permissions.hasActivityRecognition(this)) {
            return;
        }
        if (!StepService.isRunning()) {
            startStepService();
        } else if (!cfg.sensorAvailable() || cfg.sensorKind() == AppConfig.SENSOR_NONE) {
            // 服务在跑但传感器还没注册成功（例如权限是刚去系统设置里开的）：
            // 再发一次 start 让 StepService 补注册，不重置任何步数。
            try {
                StepService.start(this);
            } catch (Exception ignored) {
                // 前台服务启动限制/厂商拦截时忽略，下次 onResume 再试。
            }
        }
    }

    private void startStepService() {
        if (!Permissions.hasActivityRecognition(this)) {
            Permissions.requestStepPermissions(this);
            return;
        }
        cfg.setServiceRequested(true);
        try {
            StepService.start(this);
            SyncJobService.schedule(this);
        } catch (Exception e) {
            Toast.makeText(this, "启动失败：" + e.getClass().getSimpleName(),
                    Toast.LENGTH_LONG).show();
        }
        refresh(false);
    }

    /** 打开 App 时如果距上次尝试超过 75 秒，顺手补一次同步（避开后端 60s 幂等窗口）。 */
    private void requestSyncIfStale() {
        cfg = new AppConfig(this);
        if (!cfg.serviceRequested() || !cfg.isConfigured() || !cfg.autoSync()
                || !StepService.isRunning()) {
            return;
        }
        long age = System.currentTimeMillis() - cfg.lastAttemptAt();
        if (age > 75_000L) {
            try {
                StepService.requestSync(this);
            } catch (Exception ignored) {
                // 前台服务启动受限时等周期同步。
            }
        }
    }

    private void registerReceiver() {
        if (receiverRegistered) {
            return;
        }
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                refresh(false);
            }
        };
        IntentFilter filter = new IntentFilter(StepService.ACTION_STATE_CHANGED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(receiver, filter);
        }
        receiverRegistered = true;
    }

    private void unregisterReceiver() {
        if (!receiverRegistered) {
            return;
        }
        try {
            unregisterReceiver(receiver);
        } catch (Exception ignored) {
            // 已注销。
        }
        receiverRegistered = false;
        receiver = null;
    }

    /**
     * 处理 {@code xiaoqi://pair?base=...&token=...} 深链。
     *
     * <p>深链是「任何应用都能发」的外部入口（MainActivity 必须 exported），所以不能像
     * 普通启动参数那样信任它：这里和扫码路径共用 {@link PairPayload} 的校验（localhost、
     * 地址长度、令牌字符与长度），校验不过直接拒绝；校验通过也不立刻落盘，先在确认框里
     * 把「要连到哪台电脑」摆给用户看，点「导入」才写配置。写入后不自动打开后台计步
     * ——同步由首页横幅「启动计步」再显式确认一次，避免被别的应用塞一个地址就出网。</p>
     */
    private void handleDeepLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            return;
        }
        Uri data = intent.getData();
        if (data == null) {
            return;
        }
        if (!PairPayload.SCHEME.equalsIgnoreCase(data.getScheme())
                || !PairPayload.HOST.equalsIgnoreCase(data.getHost())) {
            return;
        }
        // 用原始 URI 整串走解析：与扫码共用同一套校验，不再自己 getQueryParameter 裸取
        PairPayload payload = PairPayload.parse(data.toString());
        if (!payload.ok) {
            Toast.makeText(this, "配对链接无效：" + payload.error, Toast.LENGTH_LONG).show();
            return;
        }
        pendingPair = payload;
        // onCreate 阶段还没 setContentView，等界面挂起来再弹确认框
        handler.post(this::confirmPairImport);
    }

    /** 深链导入前的人工确认：一要让用户看清目标地址，二是覆盖已有配对时二次确认。 */
    private void confirmPairImport() {
        final PairPayload payload = pendingPair;
        if (payload == null || pairDialogShowing || isFinishing() || isDestroyed()) {
            return;
        }
        if (payload.base.equals(cfg.normalizedBaseUrl())
                && payload.token.equals(cfg.token())) {
            pendingPair = null;
            Toast.makeText(this, "已是当前配对信息", Toast.LENGTH_SHORT).show();
            return;
        }
        pairDialogShowing = true;
        boolean replace = !cfg.normalizedBaseUrl().isEmpty();
        String message = (replace
                ? "当前连接：" + cfg.normalizedBaseUrl() + "\n将改为："
                : "将连接到：") + payload.base
                + "\n\n链接可能来自其他应用。确认后才会保存；导入后还需在首页点「启动计步」。";
        new AlertDialog.Builder(this)
                .setTitle(replace ? "替换配对信息？" : "导入配对信息？")
                .setMessage(message)
                .setNegativeButton("取消", (dialog, which) -> {
                    pendingPair = null;
                    pairDialogShowing = false;
                })
                .setPositiveButton("导入", (dialog, which) -> {
                    cfg.saveConnection(payload.base, payload.token);
                    pendingPair = null;
                    pairDialogShowing = false;
                    Toast.makeText(this, "已导入：" + payload.base, Toast.LENGTH_SHORT).show();
                    refresh(true);
                    // 不自动 setServiceRequested(true)：服务若本来就在跑，
                    // startIfNeeded 会让它换用新配置；否则等用户点首页横幅。
                    startIfNeeded();
                })
                .setOnCancelListener(dialog -> {
                    pendingPair = null;
                    pairDialogShowing = false;
                })
                .show();
    }

    private String versionName() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return "v" + info.versionName;
        } catch (Exception e) {
            return "v1.0.0";
        }
    }
}
