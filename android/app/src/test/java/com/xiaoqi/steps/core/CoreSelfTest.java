package com.xiaoqi.steps.core;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.MultiFormatWriter;
import com.google.zxing.common.BitMatrix;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 纯 JVM 自测：不依赖 Android、不依赖 JUnit、不依赖网络外网。
 *
 * <p>运行方式见 {@code tools/test-core.ps1}。覆盖三块：</p>
 * <ul>
 *   <li>StepTracker：首次基线、日切、重启、长时间断流、防跳变、降级计步器；</li>
 *   <li>SyncClient：地址归一化、请求体、令牌头、200/400/401、去重标记、探测接口；</li>
 *   <li>MiniJson：转义与字段解析。</li>
 * </ul>
 */
public final class CoreSelfTest {

    private static int passed;
    private static int failed;

    public static void main(String[] args) throws Exception {
        testDayKey();
        testTrackerBasics();
        testMidnightCarry();
        testLongGapAcrossMidnight();
        testReboot();
        testImplausibleJump();
        testDetectorFallback();
        testRollDay();
        testNormalizeBaseUrl();
        testPayload();
        testMiniJson();
        testPairPayload();
        testQrRoundTrip();
        testHttpClient();
        testHttpErrors();
        testUsageAggregatorOverlays();

        System.out.println();
        System.out.println("========================================");
        System.out.println("CoreSelfTest: " + passed + " passed, " + failed + " failed");
        System.out.println("========================================");
        if (failed > 0) {
            System.exit(1);
        }
    }

    private static void testDayKey() {
        ZoneId sh = ZoneId.of("Asia/Shanghai");
        long ms = LocalDateTime.of(2026, 11, 8, 0, 0, 0)
                .atZone(sh).toInstant().toEpochMilli();
        eq("2026-11-08", StepTracker.dayKey(ms, sh), "dayKey 零点");
        eq("2026-11-08", StepTracker.dayKey(ms + 86_399_999L, sh), "dayKey 当天最后一毫秒");
        eq("2026-11-09", StepTracker.dayKey(ms + 86_400_000L, sh), "dayKey 次日零点");
        eq(ms, StepTracker.startOfDayMs(ms + 12 * 3600_000L, sh), "startOfDayMs");
    }

    private static void testTrackerBasics() {
        ZoneId sh = ZoneId.of("Asia/Shanghai");
        long t = at(sh, 2026, 11, 8, 8, 0);
        StepTracker tracker = new StepTracker();
        tracker.onCounter(5000, t, "2026-11-08");
        eq(0L, tracker.todaySteps(), "首次只建基线，不把开机以来步数算进今天");
        tracker.onCounter(5100, t + 60_000, "2026-11-08");
        eq(100L, tracker.todaySteps(), "第二次增量 +100");
        tracker.onCounter(5200, t + 120_000, "2026-11-08");
        eq(200L, tracker.todaySteps(), "第三次增量 +100");
        tracker.onCounter(5200, t + 180_000, "2026-11-08");
        eq(200L, tracker.todaySteps(), "读数不变不加步");
    }

    private static void testMidnightCarry() {
        ZoneId sh = ZoneId.of("Asia/Shanghai");
        long t = at(sh, 2026, 11, 8, 23, 59);
        StepTracker tracker = new StepTracker("2026-11-08", 200, 5200, t);
        StepTracker.Update update = tracker.onCounter(5250, t + 6 * 60_000, "2026-11-09");
        yes(update.dayRolled, "日切标记");
        eq(50L, tracker.todaySteps(), "跨零点 6 分钟内的 50 步计入新一天");
        eq(0L, update.delta - 50L, "delta=50");
    }

    private static void testLongGapAcrossMidnight() {
        ZoneId sh = ZoneId.of("Asia/Shanghai");
        long tPrev = at(sh, 2026, 11, 7, 20, 0);
        long tNow = at(sh, 2026, 11, 8, 10, 0);
        StepTracker tracker = new StepTracker("2026-11-07", 1200, 1000, tPrev);
        StepTracker.Update update = tracker.onCounter(5000, tNow, "2026-11-08");
        yes(update.dayRolled, "跨天标记");
        eq(0L, tracker.todaySteps(), "跨天且断流 14 小时：整段丢弃，不能把昨天的步数算进今天");
        eq(5000L, tracker.lastTotal(), "基线仍推进到最新读数");
    }

    private static void testReboot() {
        ZoneId sh = ZoneId.of("Asia/Shanghai");
        long t = at(sh, 2026, 11, 8, 10, 0);
        StepTracker tracker = new StepTracker("2026-11-08", 3000, 8000, t);
        StepTracker.Update update = tracker.onCounter(20, t + 5 * 60_000, "2026-11-08");
        eq(3020L, tracker.todaySteps(), "重启后读数归零：把新读数 20 当作增量");
        eq(20L, update.delta, "重启 delta");
    }

    private static void testImplausibleJump() {
        ZoneId sh = ZoneId.of("Asia/Shanghai");
        long t = at(sh, 2026, 11, 8, 10, 0);
        StepTracker tracker = new StepTracker("2026-11-08", 100, 1000, t);
        tracker.onCounter(100_000, t + 10_000, "2026-11-08");
        eq(100L, tracker.todaySteps(), "10 秒跳 99000 步：判定异常，不计数");
    }

    private static void testDetectorFallback() {
        ZoneId sh = ZoneId.of("Asia/Shanghai");
        long t = at(sh, 2026, 11, 8, 23, 59);
        StepTracker tracker = new StepTracker();
        tracker.onDetector(t, "2026-11-08");
        tracker.onDetector(t + 1000, "2026-11-08");
        tracker.onDetector(t + 2000, "2026-11-08");
        eq(2L, tracker.todaySteps(), "降级计步器：每个事件 +1（首个只建基线）");
        tracker.onDetector(t + 2 * 60_000, "2026-11-09");
        eq(1L, tracker.todaySteps(), "降级计步器跨天清零");
    }

    private static void testRollDay() {
        StepTracker tracker = new StepTracker("2026-11-08", 500, 5000, 1L);
        yes(tracker.rollDay("2026-11-09"), "rollDay 返回 true");
        eq(0L, tracker.todaySteps(), "UI 零点刷新后显示 0");
        yes(!tracker.rollDay("2026-11-09"), "同一天再调用返回 false");
    }

    private static void testNormalizeBaseUrl() {
        eq("http://192.168.1.5:8000", SyncClient.normalizeBaseUrl("192.168.1.5:8000"), "补 http://");
        eq("http://192.168.1.5:8000", SyncClient.normalizeBaseUrl(" http://192.168.1.5:8000/ "), "去尾斜杠");
        eq("http://192.168.1.5:8000",
                SyncClient.normalizeBaseUrl("http://192.168.1.5:8000/api/ingest/health"),
                "粘贴完整上报地址");
        eq("https://example.com/xiaoqi",
                SyncClient.normalizeBaseUrl("https://example.com/xiaoqi/"), "保留部署子路径");
        eq("http://[::1]:8000", SyncClient.normalizeBaseUrl("http://[::1]:8000/"), "IPv6");
        eq("", SyncClient.normalizeBaseUrl("ftp://1.2.3.4"), "拒绝非 http(s)");
        eq("", SyncClient.normalizeBaseUrl(""), "空输入");
        eq("", SyncClient.normalizeBaseUrl("   "), "空白输入");
    }

    private static void testPayload() {
        String payload = SyncClient.buildPayload(3210, 1789526000000L, "android-abc");
        yes(payload.contains("\"steps\":3210"), "payload steps");
        yes(payload.contains("\"source\":\"android-app\""), "payload source");
        yes(payload.contains("\"device_id\":\"android-abc\""), "payload device");
        yes(payload.contains("\"ts\":1789526000000"), "payload ts");
        String escaped = SyncClient.buildPayload(1, 2, "a\"b\\c\nx");
        yes(escaped.contains("a\\\"b\\\\c\\nx"), "device_id JSON 转义");
        eq(0L, payloadSteps(SyncClient.buildPayload(-5, 2, "x")), "负数步数归零");
        no(payload.contains("screen_minutes"), "无使用权限时不带应用时长");

        long[] hourly = new long[24];
        hourly[9] = 18;
        List<SyncClient.AppUse> top = Arrays.asList(
                new SyncClient.AppUse("com.a", "微信", 60),
                new SyncClient.AppUse("com.b", "知乎", 39));
        List<List<SyncClient.AppUse>> hourApps = new ArrayList<>();
        for (int h = 0; h < 24; h++) {
            hourApps.add(h == 9
                    ? Collections.singletonList(new SyncClient.AppUse("com.a", "微信", 18))
                    : Collections.<SyncClient.AppUse>emptyList());
        }
        SyncClient.Usage usage = new SyncClient.Usage(99, hourly, top, hourApps);
        String withUsage = SyncClient.buildPayload(3210, 1789526000000L, "android-abc", usage);
        yes(withUsage.contains("\"screen_minutes\":99"), "payload screen_minutes");
        yes(withUsage.contains("\"screen_hourly\":[0,0,0,0,0,0,0,0,0,18,0,0,0,0,0,0,0,0,0,0,0,0,0,0]"),
                "payload screen_hourly 固定 24 项");
        yes(withUsage.contains("\"top_apps\":[{\"pkg\":\"com.a\",\"label\":\"微信\",\"minutes\":60},"
                + "{\"pkg\":\"com.b\",\"label\":\"知乎\",\"minutes\":39}]"), "payload top_apps 带显示名");
        yes(withUsage.contains("\"hour_apps\":["), "payload hour_apps");
        yes(withUsage.contains("[{\"pkg\":\"com.a\",\"label\":\"微信\",\"minutes\":18}]"),
                "payload hour_apps 带应用明细和显示名");
        no(withUsage.contains("usage_source"), "旧调用方不声明 usage_source");
        SyncClient.Usage dailyUsage = new SyncClient.Usage(99, hourly, top, hourApps, "daily");
        String withSource = SyncClient.buildPayload(3210, 1789526000000L, "android-abc",
                dailyUsage);
        yes(withSource.contains("\"usage_source\":\"daily\""), "payload usage_source");
        SyncClient.Usage badSource = new SyncClient.Usage(99, hourly, top, hourApps, "bogus");
        eq("", badSource.usageSource, "未知 usage_source 被清空");

        List<SyncClient.AppUse> topMany = new ArrayList<>();
        for (int i = 0; i < 9; i++) {
            topMany.add(new SyncClient.AppUse("com.app" + i, "应用" + i, i + 1));
        }
        List<SyncClient.AppUse> nine = new ArrayList<>();
        for (int i = 0; i < 9; i++) {
            nine.add(new SyncClient.AppUse("com.hour" + i, "小时应用" + i, i + 1));
        }
        List<List<SyncClient.AppUse>> manyHours = new ArrayList<>();
        for (int h = 0; h < 24; h++) {
            manyHours.add(h == 0 ? nine : Collections.<SyncClient.AppUse>emptyList());
        }
        SyncClient.Usage capped = new SyncClient.Usage(2000, new long[]{1}, topMany, manyHours);
        eq(1440L, capped.screenMinutes, "screen_minutes 上限");
        eq(24, capped.screenHourly.length, "screen_hourly 补齐 24 项");
        eq(8, capped.topApps.size(), "top_apps 最多 8 条");
        eq(8, capped.hourApps.get(0).size(), "hour_apps 每小时最多 8 条");
        eq(24, capped.hourApps.size(), "hour_apps 固定 24 个小时");
        SyncClient.Usage clamped = new SyncClient.Usage(
                -1, new long[]{99},
                Collections.singletonList(new SyncClient.AppUse("", "空包名", 5)),
                Collections.singletonList(
                        Collections.singletonList(new SyncClient.AppUse("com.a", "", 99))));
        eq(0L, clamped.screenMinutes, "screen_minutes 不小于 0");
        eq(60L, clamped.screenHourly[0], "screen_hourly 每小时不超过 60");
        eq(0, clamped.topApps.size(), "空包名不进入 top_apps");
        eq(60L, clamped.hourApps.get(0).get(0).minutes, "hour_apps 每小时应用不超过 60");
    }

    private static long payloadSteps(String payload) {
        Long value = MiniJson.longField(payload, "steps");
        return value == null ? -1 : value;
    }

    private static void testMiniJson() {
        String json = "{\"ok\":true,\"deduped\":false,\"steps\":3210,"
                + "\"error\":\"BAD_TOKEN\",\"msg\":\"a\\\"b\\n\"}";
        eq(Boolean.TRUE, MiniJson.boolField(json, "ok"), "bool true");
        eq(Boolean.FALSE, MiniJson.boolField(json, "deduped"), "bool false");
        eq(3210L, MiniJson.longField(json, "steps"), "long");
        eq("BAD_TOKEN", MiniJson.stringField(json, "error"), "string");
        eq("a\"b\n", MiniJson.stringField(json, "msg"), "unescape");
        eq(null, MiniJson.stringField(json, "missing"), "缺失返回 null");
        eq("中文 \"引号\" \\ 反斜杠",
                MiniJson.unescape(MiniJson.escape("中文 \"引号\" \\ 反斜杠")), "escape/unescape 往返");
    }

    private static void testPairPayload() {
        PairPayload deep = PairPayload.parse(
                "xiaoqi://pair?base=http%3A%2F%2F10.123.148.111%3A8000&token=tP0COULDMv8Rw3AeSaDk6w");
        yes(deep.ok, "深链配对码可解析");
        eq("http://10.123.148.111:8000", deep.base, "深链 base 做 URL 解码");
        eq("tP0COULDMv8Rw3AeSaDk6w", deep.token, "深链 token 原样保留");

        PairPayload json = PairPayload.parse(
                "{\"v\":1,\"base\":\"http://192.168.1.5:8000\",\"token\":\"abc_D-1\"}");
        yes(json.ok, "JSON 配对码可解析");
        eq("http://192.168.1.5:8000", json.base, "JSON base");
        eq("abc_D-1", json.token, "JSON token");

        PairPayload plain = PairPayload.parse("xiaoqi://pair?base=10.1.1.1:8000&token=x");
        yes(plain.ok, "缺协议头的地址也能补全");
        eq("http://10.1.1.1:8000", plain.base, "自动补 http://");

        PairPayload trailing = PairPayload.parse(
                "xiaoqi://pair?base=http%3A%2F%2F10.1.1.1%3A8000%2F&token=x");
        yes(trailing.ok, "尾部斜杠可容忍");
        eq("http://10.1.1.1:8000", trailing.base, "尾部斜杠被去掉");

        PairPayload bom = PairPayload.parse(
                "\uFEFF  xiaoqi://pair?base=http%3A%2F%2F10.1.1.1%3A8000&token=x  ");
        yes(bom.ok, "BOM 与首尾空白会被清掉");

        no(PairPayload.parse("http://example.com/pair?base=x&token=y").ok,
                "普通网址不是配对码");
        no(PairPayload.parse("xiaoqi://pair?token=x").ok, "缺 base 被拒绝");
        no(PairPayload.parse("xiaoqi://pair?base=http%3A%2F%2F10.1.1.1%3A8000").ok,
                "缺 token 被拒绝");
        no(PairPayload.parse(null).ok, "null 被拒绝");
        no(PairPayload.parse("").ok, "空串被拒绝");

        no(PairPayload.parse("xiaoqi://pair?base=http%3A%2F%2F127.0.0.1%3A8000&token=x").ok,
                "127.0.0.1 被拒绝（手机连不到电脑自己）");
        no(PairPayload.parse("xiaoqi://pair?base=http%3A%2F%2Flocalhost%3A8000&token=x").ok,
                "localhost 被拒绝");

        StringBuilder longToken = new StringBuilder();
        for (int i = 0; i < PairPayload.MAX_TOKEN_LEN + 1; i++) {
            longToken.append('a');
        }
        no(PairPayload.parse("xiaoqi://pair?base=http%3A%2F%2F10.1.1.1%3A8000&token="
                + longToken).ok, "超长 token 被拒绝");

        no(PairPayload.parse("xiaoqi://pair?base=http%3A%2F%2F10.1.1.1%3A8000"
                + "&token=a%20b").ok, "含空格的 token 被拒绝");
    }

    private static void testQrRoundTrip() throws Exception {
        String payload = "xiaoqi://pair?base=http://10.123.148.111:8000&token=TESTTOKEN123";
        int size = 480;
        BitMatrix matrix = new MultiFormatWriter().encode(
                payload, BarcodeFormat.QR_CODE, size, size);
        // 造一帧 NV21：Y 平面用黑白亮度填充，UV 平面留 0（解码只看 Y）
        byte[] frame = new byte[size * size * 3 / 2];
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                frame[y * size + x] = matrix.get(x, y) ? (byte) 0x00 : (byte) 0xFF;
            }
        }
        QrDecoder decoder = new QrDecoder();
        String text = decoder.decodeNv21(frame, size, size);
        yes(text != null && text.equals(payload), "NV21 帧能解回配对码原文");

        boolean matched = PairPayload.parse(text == null ? "" : text).ok;
        yes(matched, "解出的文本能通过 PairPayload 校验");

        no(decoder.decodeNv21(new byte[size * size], size, size) != null,
                "全黑帧不会误判出内容");
        no(decoder.decodeNv21(null, size, size) != null, "null 帧安全返回 null");
        no(decoder.decodeNv21(new byte[10], size, size) != null, "短帧安全返回 null");
    }

    private static void testHttpClient() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        AtomicReference<String> lastBody = new AtomicReference<>("");
        AtomicReference<String> lastToken = new AtomicReference<>("");
        server.createContext("/api/ingest/health", exchange -> {
            String body = readAll(exchange.getRequestBody());
            lastBody.set(body);
            lastToken.set(exchange.getRequestHeaders().getFirst("X-Xiaoqi-Token"));
            if (!"test-token".equals(lastToken.get())) {
                respond(exchange, 401, "{\"ok\":false,\"error\":\"BAD_TOKEN\"}");
                return;
            }
            if (body == null || !body.contains("\"steps\":")) {
                respond(exchange, 400, "{\"ok\":false,\"error\":\"INVALID_FIELD\",\"field\":\"steps\"}");
                return;
            }
            boolean deduped = body.contains("\"steps\":111");
            respond(exchange, 200, "{\"ok\":true,\"deduped\":" + deduped + "}");
        });
        server.createContext("/api/token", exchange ->
                respond(exchange, 200, "{\"token\":\"abc-123\",\"endpoint\":\"/api/ingest/health\"}"));
        server.createContext("/api/health", exchange ->
                respond(exchange, 200, "{\"ok\":true,\"version\":\"0.1.0\",\"clients\":2}"));
        server.createContext("/api/state", exchange ->
                respond(exchange, 200, "{\"v\":1,\"phone\":{\"steps\":3210,"
                        + "\"updated_ts\":1789525000000,\"stale\":false}}"));
        server.start();
        try {
            int port = server.getAddress().getPort();
            String base = "http://127.0.0.1:" + port + "/";
            SyncConfig cfg = new SyncConfig(base, "test-token", "android-test");

            SyncResult result = SyncClient.push(cfg, 4321, 1789526000000L);
            yes(result.ok, "HTTP 200 -> ok");
            no(result.deduped, "非重复 -> deduped=false");
            yes(lastBody.get().contains("\"source\":\"android-app\""), "实际请求包含 source");
            yes(lastBody.get().contains("\"device_id\":\"android-test\""), "实际请求包含 device_id");
            eq("test-token", lastToken.get(), "实际请求带令牌头");

            SyncResult deduped = SyncClient.push(cfg, 111, 1789526001000L);
            yes(deduped.ok && deduped.deduped, "200 + deduped=true 解析");

            SyncClient.TokenResult token = SyncClient.fetchToken(base);
            yes(token.ok && "abc-123".equals(token.token), "取令牌");

            SyncClient.HealthResult health = SyncClient.health(base);
            yes(health.ok && "0.1.0".equals(health.version) && health.clients == 2, "health 探测");

            SyncClient.RemoteState state = SyncClient.fetchState(base);
            yes(state.ok && Long.valueOf(3210L).equals(state.steps)
                    && Long.valueOf(1789525000000L).equals(state.updatedTs)
                    && !state.stale, "state 探测");
        } finally {
            server.stop(0);
        }
    }

    private static void testHttpErrors() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/ingest/health", exchange ->
                respond(exchange, 401, "{\"ok\":false,\"error\":\"BAD_TOKEN\"}"));
        server.start();
        try {
            SyncConfig cfg = new SyncConfig("http://127.0.0.1:" + server.getAddress().getPort(),
                    "wrong", "android-test");
            SyncResult result = SyncClient.push(cfg, 1, 2L);
            no(result.ok, "401 -> not ok");
            yes(result.isAuthError(), "401 -> authError");
            eq(401, result.httpCode, "401 code");
            eq("BAD_TOKEN", result.error, "401 解析 BAD_TOKEN（不能因流式模式丢响应体）");
            yes(result.message.contains("令牌"), "401 文案含令牌");
        } finally {
            server.stop(0);
        }
    }

    private static void testUsageAggregatorOverlays() {
        final long m = 60_000L;
        final String game = "com.tencent.tmgp.sgame";
        final String systemUi = "com.android.systemui";
        final List<String> excludes = Arrays.asList(
                systemUi, "com.vivo.gamecube", "com.launcher", "com.xiaoqi.steps");
        final List<String> closing = Arrays.asList("com.launcher", "com.xiaoqi.steps");

        // 报告中的现象：游戏被通知栏/游戏助手盖住，系统只发 PAUSED + SystemUI 事件，
        // 没有补游戏的 RESUMED。不能把这 30 分钟截成 10 分钟。
        List<UsageAggregator.Event> overlay = new ArrayList<>();
        overlay.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        overlay.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        overlay.add(new UsageAggregator.Event(10 * m, systemUi, UsageAggregator.TYPE_RESUMED));
        overlay.add(new UsageAggregator.Event(10 * m + 1000, systemUi, UsageAggregator.TYPE_PAUSED));
        UsageAggregator.DayStats withOverlay = UsageAggregator.aggregateDay(
                overlay, 0, 30 * m, excludes, closing, 1);
        eq(30L, withOverlay.totalMinutes, "系统覆盖层打断后：总时长不丢");
        eq(30L, appMinutes(withOverlay, game), "系统覆盖层打断后：游戏时长不丢");
        no(appMinutes(withOverlay, systemUi) > 0L, "SystemUI 不进入排行");

        // vivo 游戏魔盒是独立包，不在 SystemUI 里；它盖住游戏时也不能把游戏收尾。
        List<UsageAggregator.Event> vivoOverlay = new ArrayList<>();
        vivoOverlay.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        vivoOverlay.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        vivoOverlay.add(new UsageAggregator.Event(10 * m, "com.vivo.gamecube",
                UsageAggregator.TYPE_RESUMED));
        UsageAggregator.DayStats fromVivo = UsageAggregator.aggregateDay(
                vivoOverlay, 0, 30 * m, excludes, closing, 1);
        eq(30L, appMinutes(fromVivo, game), "vivo 游戏魔盒覆盖：游戏时长不丢");
        eq(0L, appMinutes(fromVivo, "com.vivo.gamecube"), "vivo 游戏魔盒不进入排行");

        // 待定暂停后出现了系统覆盖层，之后用户又切到另一个真实应用：
        // 覆盖层时间按约定归属游戏，游戏收尾到新应用 RESUMED。
        List<UsageAggregator.Event> overlayThenApp = new ArrayList<>();
        overlayThenApp.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        overlayThenApp.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        overlayThenApp.add(new UsageAggregator.Event(10 * m, systemUi, UsageAggregator.TYPE_RESUMED));
        overlayThenApp.add(new UsageAggregator.Event(20 * m, "com.tencent.mm",
                UsageAggregator.TYPE_RESUMED));
        UsageAggregator.DayStats appAfterOverlay = UsageAggregator.aggregateDay(
                overlayThenApp, 0, 30 * m, excludes, closing, 1);
        eq(20L, appMinutes(appAfterOverlay, game), "覆盖层后切到真实应用：游戏算到新应用 RESUMED");
        eq(10L, appMinutes(appAfterOverlay, "com.tencent.mm"), "真实应用从 RESUMED 开始算");

        // 待定暂停后用户真的回到桌面：按暂停收尾，不能把桌面时间算给游戏。
        List<UsageAggregator.Event> home = new ArrayList<>();
        home.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        home.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        home.add(new UsageAggregator.Event(10 * m, "com.launcher", UsageAggregator.TYPE_RESUMED));
        UsageAggregator.DayStats wentHome = UsageAggregator.aggregateDay(
                home, 0, 30 * m, excludes, closing, 1);
        eq(10L, wentHome.totalMinutes, "回到桌面：总时长停在暂停点");
        eq(10L, appMinutes(wentHome, game), "回到桌面：游戏停在暂停点");

        // 没有覆盖层，直接切到另一个真实应用：游戏按暂停点收尾。
        List<UsageAggregator.Event> switchApp = new ArrayList<>();
        switchApp.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        switchApp.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        switchApp.add(new UsageAggregator.Event(12 * m, "com.tencent.mm",
                UsageAggregator.TYPE_RESUMED));
        UsageAggregator.DayStats switched = UsageAggregator.aggregateDay(
                switchApp, 0, 30 * m, excludes, closing, 1);
        eq(10L, appMinutes(switched, game), "普通切换：游戏按暂停点收尾");
        eq(18L, appMinutes(switched, "com.tencent.mm"), "普通切换：新应用从 RESUMED 开始算");

        // 游戏自己又 RESUMED（没有别的应用）：按同一段继续，不丢中间。
        List<UsageAggregator.Event> resumeSame = new ArrayList<>();
        resumeSame.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        resumeSame.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        resumeSame.add(new UsageAggregator.Event(12 * m, game, UsageAggregator.TYPE_RESUMED));
        UsageAggregator.DayStats resumed = UsageAggregator.aggregateDay(
                resumeSame, 0, 30 * m, excludes, closing, 1);
        eq(30L, appMinutes(resumed, game), "同一应用 RESUMED：继续累计");

        // 覆盖层后直接灭屏：覆盖层时间归属游戏，直到灭屏。
        List<UsageAggregator.Event> overlayOff = new ArrayList<>();
        overlayOff.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        overlayOff.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        overlayOff.add(new UsageAggregator.Event(10 * m, systemUi, UsageAggregator.TYPE_RESUMED));
        overlayOff.add(new UsageAggregator.Event(15 * m, systemUi, UsageAggregator.TYPE_SCREEN_OFF));
        UsageAggregator.DayStats off = UsageAggregator.aggregateDay(
                overlayOff, 0, 30 * m, excludes, closing, 1);
        eq(15L, appMinutes(off, game), "覆盖层后灭屏：游戏算到灭屏");

        // 没有覆盖层、也没有后续事件的暂停：按暂停点收尾，避免把整天算给游戏。
        List<UsageAggregator.Event> barePause = new ArrayList<>();
        barePause.add(new UsageAggregator.Event(0, game, UsageAggregator.TYPE_RESUMED));
        barePause.add(new UsageAggregator.Event(10 * m, game, UsageAggregator.TYPE_PAUSED));
        UsageAggregator.DayStats bare = UsageAggregator.aggregateDay(
                barePause, 0, 30 * m, excludes, closing, 1);
        eq(10L, appMinutes(bare, game), "孤立暂停：按暂停点收尾");
    }

    private static long appMinutes(UsageAggregator.DayStats stats, String pkg) {
        for (UsageAggregator.AppUsage app : stats.apps) {
            if (app.pkg.equals(pkg)) {
                return app.minutes;
            }
        }
        return 0L;
    }

    private static void respond(HttpExchange exchange, int code, String body) throws java.io.IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.sendResponseHeaders(code, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private static String readAll(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[2048];
        int n;
        while ((n = in.read(chunk)) != -1) {
            buffer.write(chunk, 0, n);
        }
        return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
    }

    private static long at(ZoneId zone, int y, int m, int d, int h, int min) {
        return LocalDateTime.of(y, m, d, h, min).atZone(zone).toInstant().toEpochMilli();
    }

    private static void eq(Object expected, Object actual, String name) {
        boolean same = expected == null ? actual == null : expected.equals(actual);
        if (same) {
            passed++;
            System.out.println("  PASS  " + name);
        } else {
            failed++;
            System.out.println("  FAIL  " + name + "  (expected=" + expected + ", actual=" + actual + ")");
        }
    }

    private static void yes(boolean value, String name) {
        eq(Boolean.TRUE, value, name);
    }

    private static void no(boolean value, String name) {
        eq(Boolean.FALSE, value, name);
    }
}
