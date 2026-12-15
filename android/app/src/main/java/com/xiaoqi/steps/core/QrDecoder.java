package com.xiaoqi.steps.core;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.GlobalHistogramBinarizer;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;

/**
 * 二维码解码器 —— 只依赖 ZXing core，不依赖 Android，可在 JVM 上自测。
 *
 * <h3>为什么只收 NV21</h3>
 * Android Camera 的预览回调默认就是 NV21（YUV420sp），每帧 {@code w*h*3/2} 字节，
 * 前 {@code w*h} 字节是 Y（亮度），而二维码识别只看亮度。所以直接把这半张图交给 ZXing，
 * 省掉一次 {@code android.graphics} 颜色转换 —— 这是移动端最贵的一段开销。
 *
 * <h3>三个刻意的选择</h3>
 * <ul>
 *   <li>{@code POSSIBLE_FORMATS} 只开 QR_CODE：多格式会依次尝试，每帧差几十毫秒，
 *       体感就是"举着手机等半天"。</li>
 *   <li>{@code TRY_HARDER} 打开：屏幕反光、角度偏一点时它才会做多轮采样。</li>
 *   <li>二值化用 {@link GlobalHistogramBinarizer} 而不是 HybridBinarizer：
 *       手机预览帧是"中心有码、四角杂物"，全局直方图更稳也更省算力。</li>
 * </ul>
 *
 * <h3>线程模型</h3>
 * {@link MultiFormatReader} 有内部状态，<strong>不可多线程共享</strong>。
 * 一个 {@code QrDecoder} 实例对应一个解码线程（ScanActivity 用单线程 Executor 保证）。
 */
public final class QrDecoder {

    private final MultiFormatReader reader;

    public QrDecoder() {
        reader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        List<BarcodeFormat> formats = new ArrayList<>();
        formats.add(BarcodeFormat.QR_CODE);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, formats);
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        reader.setHints(hints);
    }

    /**
     * 从一帧 NV21 预览数据里找二维码。
     *
     * @param data NV21 帧，长度必须是 {@code width*height*3/2} 或至少 {@code width*height}
     * @param width  预览宽
     * @param height 预览高
     * @return 解出的文本；没找到或出错返回 null（调用方继续下一帧即可，不必上报错误）
     */
    public String decodeNv21(byte[] data, int width, int height) {
        if (data == null || width <= 0 || height <= 0) {
            return null;
        }
        int ySize = width * height;
        if (data.length < ySize) {
            return null;
        }
        try {
            // 只取 Y 平面：data[0..ySize]，并声明 rowStride = width（相机连续排布时成立）
            PlanarYUVLuminanceSource source = new PlanarYUVLuminanceSource(
                    data, width, height, 0, 0, width, height, false);
            BinaryBitmap bitmap = new BinaryBitmap(new GlobalHistogramBinarizer(source));
            Result result = reader.decodeWithState(bitmap);
            if (result == null) {
                return null;
            }
            String text = result.getText();
            return text == null || text.isEmpty() ? null : text;
        } catch (Throwable ignored) {
            // NotFoundException / ChecksumException / FormatException 都是"这一帧没读出来"，
            // 属于正常现象，安静跳过，让下一帧继续。
            return null;
        } finally {
            reader.reset();
        }
    }

    /** 供自测用：把"要生成什么格式"暴露出来，避免测试和实现对不上。 */
    public static EnumSet<BarcodeFormat> supportedFormats() {
        return EnumSet.of(BarcodeFormat.QR_CODE);
    }
}
