package com.xiaoqi.steps.core;

import java.net.URI;
import java.net.URLDecoder;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 配对二维码的解析器 —— 纯 Java，不依赖 Android，可直接在 JVM 上跑测试。
 *
 * <h3>为什么单独一个类</h3>
 * 扫码的难点不在"拍照"，而在"扫到的东西是不是一个合法的配对码"。相机预览、解码库
 * 都必须真机验证，唯独这里能靠自测把边界钉死：scheme 对不对、token 空不空、base 是不是
 * localhost（手机根本连不到电脑自己）。把校验放这儿，扫码界面就只负责"拿到字符串"。
 *
 * <h3>支持两种格式</h3>
 * <ol>
 *   <li>深链（电脑端二维码默认用这个，和 {@code AndroidManifest.xml} 里注册的
 *       {@code xiaoqi://pair} 完全一致，两套入口行为统一）：
 *       <pre>xiaoqi://pair?base=http%3A%2F%2F10.123.148.111%3A8000&amp;token=xxx</pre></li>
 *   <li>JSON（给以后的自定义二维码/配置导入留的口子）：
 *       <pre>{"v":1,"base":"http://10.123.148.111:8000","token":"xxx"}</pre></li>
 * </ol>
 *
 * <p>解析结果不可变：{@link #ok} 为 false 时 {@link #error} 是给人看的中文原因，
 * 调用方直接展示即可，不要自己再编一套文案。</p>
 */
public final class PairPayload {

    /** 深链 scheme，必须与 Manifest 里 {@code <data android:scheme="xiaoqi"/>} 一致。 */
    public static final String SCHEME = "xiaoqi";
    /** 深链 host，对应 {@code android:host="pair"}。 */
    public static final String HOST = "pair";

    /** 令牌上限：后端 token_urlsafe(16) 约 22 字符，留足余量但不能无限长。 */
    public static final int MAX_TOKEN_LEN = 200;
    /** 地址上限：防御畸形二维码把输入框撑爆。 */
    public static final int MAX_BASE_LEN = 500;

    public final boolean ok;
    public final String base;
    public final String token;
    public final String error;

    private PairPayload(boolean ok, String base, String token, String error) {
        this.ok = ok;
        this.base = base;
        this.token = token;
        this.error = error;
    }

    /** 构造失败结果（给扫码界面直接展示用）。 */
    public static PairPayload fail(String error) {
        return new PairPayload(false, "", "", error == null ? "未知错误" : error);
    }

    /**
     * 解析二维码文本。
     *
     * @param raw 解码库吐出来的原始文本，允许带空白/BOM/零宽字符
     * @return 永远非 null；{@link #ok} 为 false 时看 {@link #error}
     */
    public static PairPayload parse(String raw) {
        if (raw == null) {
            return fail("二维码是空的");
        }
        String text = clean(raw);
        if (text.isEmpty()) {
            return fail("二维码是空的");
        }
        if (text.startsWith("{")) {
            return parseJson(text);
        }
        return parseDeepLink(text);
    }

    /** 去掉首尾空白与常见不可见字符（扫码库偶尔会带上）。 */
    private static String clean(String raw) {
        String s = raw;
        s = s.replace("\uFEFF", "").replace("\u200B", "").replace("\u200C", "");
        s = s.trim();
        return s;
    }

    // ------------------------------------------------------------------
    // 深链
    // ------------------------------------------------------------------

    private static PairPayload parseDeepLink(String text) {
        String lower = text.toLowerCase(Locale.ROOT);
        String prefix = SCHEME + "://" + HOST;
        if (!lower.startsWith(prefix)) {
            return fail("不是小栖配对码（应以 " + prefix + " 开头）");
        }
        String rest = text.substring(prefix.length());
        if (rest.startsWith("/")) {
            rest = rest.substring(1);           // 容忍 xiaoqi://pair/?...
        }
        if (!rest.startsWith("?")) {
            return fail("配对码缺少参数（应带 ?base=...&token=...）");
        }
        Map<String, String> query = parseQuery(rest.substring(1));
        return build(query.get("base"), query.get("token"));
    }

    private static Map<String, String> parseQuery(String query) {
        Map<String, String> out = new LinkedHashMap<>();
        for (String pair : query.split("&")) {
            if (pair.isEmpty()) {
                continue;
            }
            int eq = pair.indexOf('=');
            String key = eq >= 0 ? pair.substring(0, eq) : pair;
            String value = eq >= 0 ? pair.substring(eq + 1) : "";
            // 二维码里 %3A%2F%2F 是常态（URL 编码），必须解码后再校验
            out.put(decode(key), decode(value));
        }
        return out;
    }

    private static String decode(String value) {
        if (value == null) {
            return "";
        }
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }

    // ------------------------------------------------------------------
    // JSON
    // ------------------------------------------------------------------

    private static PairPayload parseJson(String text) {
        String base = MiniJson.stringField(text, "base");
        String token = MiniJson.stringField(text, "token");
        return build(base, token);
    }

    // ------------------------------------------------------------------
    // 校验
    // ------------------------------------------------------------------

    private static PairPayload build(String baseRaw, String tokenRaw) {
        String base = baseRaw == null ? "" : baseRaw.trim();
        String token = tokenRaw == null ? "" : tokenRaw.trim();

        if (base.isEmpty()) {
            return fail("配对码里没有电脑地址");
        }
        if (token.isEmpty()) {
            return fail("配对码里没有令牌");
        }
        if (base.length() > MAX_BASE_LEN) {
            return fail("电脑地址过长");
        }
        if (token.length() > MAX_TOKEN_LEN) {
            return fail("令牌长度异常（超过 " + MAX_TOKEN_LEN + " 字符）");
        }
        if (!isTokenCharsAllowed(token)) {
            return fail("令牌含异常字符（应只有字母、数字、- _）");
        }

        // 复用 SyncClient 的地址归一化：补 http://、去尾斜杠、剥接口后缀
        String normalized = SyncClient.normalizeBaseUrl(base);
        if (normalized == null || normalized.isEmpty()) {
            return fail("电脑地址格式不对（应形如 http://192.168.1.5:8000）");
        }

        String host = hostOf(normalized);
        if (host.isEmpty()) {
            return fail("电脑地址里没有主机名");
        }
        // 这一条最容易踩：电脑上用 localhost 生成二维码，手机永远连不上
        if ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)
                || "::1".equals(host) || "[::1]".equals(host)) {
            return fail("二维码里是 localhost，手机连不到电脑。请在电脑上用局域网 IP 重新生成二维码");
        }
        return new PairPayload(true, normalized, token, "");
    }

    /** 后端令牌由 secrets.token_urlsafe 生成：只可能是 ASCII 可见字符。 */
    private static boolean isTokenCharsAllowed(String token) {
        for (int i = 0; i < token.length(); i++) {
            char c = token.charAt(i);
            if (c < 0x21 || c > 0x7e) {
                return false;
            }
        }
        return true;
    }

    private static String hostOf(String url) {
        try {
            URI uri = new URI(url);
            String host = uri.getHost();
            if (host == null) {
                return "";
            }
            return host;
        } catch (Exception e) {
            return "";
        }
    }
}
