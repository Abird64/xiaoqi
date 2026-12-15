package com.xiaoqi.steps;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.Typeface;
import android.hardware.Camera;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.xiaoqi.steps.core.PairPayload;
import com.xiaoqi.steps.core.QrDecoder;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 扫码配对：实时相机预览 + ZXing core 逐帧解码，识别成功即把 base/token 交回上一页。
 *
 * <h3>为什么不做"拍照后识别"</h3>
 * 拍照要先等对焦、再进相册流程，用户看不到画面就不知道有没有对准；实时预览能立刻反馈。
 *
 * <h3>用旧 Camera API 的原因</h3>
 * min-api 26 起 Camera2 才完全稳定，且 Camera2 的会话/请求模板代码量是 Camera 的十倍。
 * 这个页面只需要"预览 + 每帧的 NV21 数据"，旧 API 一条线程就够，也免了 CameraX 依赖。
 * 代价是 API 21+ 全部可用、但被标记 deprecated —— 本项目 min-api 26，够用。
 *
 * <h3>真机上最容易翻车的三点（都已处理）</h3>
 * <ol>
 *   <li>预览方向：相机传感器的坐标系和屏幕不一致，必须按 {@code displayOrientation} 旋转，
 *       否则画面横躺、用户永远对不准。</li>
 *   <li>帧格式：必须显式 {@code setPreviewFormat(ImageFormat.NV21)}，否则个别机型给的是
 *       YV12，解码出来的图像上下颠倒。</li>
 *   <li>释放：{@code onPause} 必须 stopPreview + release，否则再次进入页面时
 *       {@code Camera.open()} 直接抛 RuntimeException（相机被自己占着）。</li>
 * </ol>
 */
public final class ScanActivity extends Activity
        implements SurfaceHolder.Callback, Camera.PreviewCallback {

    public static final String EXTRA_BASE = "pair_base";
    public static final String EXTRA_TOKEN = "pair_token";
    public static final String EXTRA_RAW = "pair_raw";
    public static final String EXTRA_ERROR = "pair_error";

    private static final int REQUEST_CAMERA = 1001;
    /** 单帧解码间隔：约 3 fps，够快又不至于把中端机 CPU 打满。 */
    private static final long MIN_DECODE_GAP_MS = 300L;
    /** 预览分辨率上限：1280x1024。再大只是多烧内存，识别率不会更高。 */
    private static final int MAX_PREVIEW_PIXELS = 1280 * 1024;

    private FrameLayout root;
    private SurfaceView previewView;
    private SurfaceHolder holder;
    private TextView hintView;
    private TextView titleView;

    private Camera camera;
    private int cameraId = -1;
    private int previewWidth;
    private int previewHeight;
    private boolean surfaceReady;
    private boolean handled;
    private long lastDecodeMs;

    private final AtomicBoolean decoding = new AtomicBoolean(false);
    private final QrDecoder decoder = new QrDecoder();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Ui.systemBars(this);
        setContentView(buildUi());

        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            fail("这台设备没有相机，无法扫码。请回设置页手动填写地址与令牌。");
            return;
        }
        if (!hasCameraPermission()) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQUEST_CAMERA);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (hasCameraPermission() && surfaceReady) {
            startCamera();
        }
    }

    @Override
    protected void onPause() {
        stopCamera();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        worker.shutdownNow();
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    // ------------------------------------------------------------------
    // UI
    // ------------------------------------------------------------------

    private FrameLayout buildUi() {
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        previewView = new SurfaceView(this);
        root.addView(previewView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        holder = previewView.getHolder();
        holder.addCallback(this);

        titleView = Ui.text(this, "扫码配对", 16, Color.WHITE, Typeface.BOLD, "sans-serif-medium");
        titleView.setGravity(Gravity.CENTER);
        titleView.setBackgroundColor(0xCC101418);
        titleView.setPadding(0, Ui.dp(this, 16), 0, Ui.dp(this, 12));
        FrameLayout.LayoutParams titleLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP);
        root.addView(titleView, titleLp);

        hintView = Ui.text(this,
                "对准电脑屏幕上的配对二维码\n识别成功会自动填好地址和令牌",
                13, 0xFFE6EDF3, Typeface.NORMAL, "sans-serif");
        hintView.setGravity(Gravity.CENTER);
        hintView.setBackgroundColor(0xB3101418);
        hintView.setPadding(Ui.dp(this, 16), Ui.dp(this, 12),
                Ui.dp(this, 16), Ui.dp(this, 18));
        FrameLayout.LayoutParams hintLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM);
        root.addView(hintView, hintLp);

        return root;
    }

    private void setHint(String message) {
        if (hintView != null) {
            hintView.setText(message);
        }
    }

    private void fail(String message) {
        if (handled) {
            return;
        }
        Intent data = new Intent();
        data.putExtra(EXTRA_ERROR, message);
        setResult(RESULT_CANCELED, data);
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        finish();
    }

    // ------------------------------------------------------------------
    // 权限
    // ------------------------------------------------------------------

    private boolean hasCameraPermission() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                          int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_CAMERA) {
            return;
        }
        boolean granted = grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (granted) {
            if (surfaceReady) {
                startCamera();
            }
        } else {
            fail("没有相机权限，无法扫码。请回设置页手动填写地址与令牌。");
        }
    }

    // ------------------------------------------------------------------
    // 相机
    // ------------------------------------------------------------------

    private int findCameraId() {
        int back = -1;
        for (int i = 0; i < Camera.getNumberOfCameras(); i++) {
            Camera.CameraInfo info = new Camera.CameraInfo();
            Camera.getCameraInfo(i, info);
            if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) {
                back = i;
                break;
            }
        }
        if (back >= 0) {
            return back;
        }
        return Camera.getNumberOfCameras() > 0 ? 0 : -1;
    }

    private void startCamera() {
        if (camera != null || handled) {
            return;
        }
        cameraId = findCameraId();
        if (cameraId < 0) {
            fail("这台设备没有可用相机，请回设置页手动填写地址与令牌。");
            return;
        }
        try {
            camera = Camera.open(cameraId);
        } catch (RuntimeException e) {
            camera = null;
            fail("相机打不开（可能被其他应用占用），请稍后重试或手动填写。");
            return;
        }

        Camera.Parameters params = camera.getParameters();
        List<Camera.Size> sizes = params.getSupportedPreviewSizes();
        Camera.Size best = choosePreviewSize(sizes);
        if (best != null) {
            previewWidth = best.width;
            previewHeight = best.height;
            params.setPreviewSize(previewWidth, previewHeight);
        } else {
            Camera.Size current = params.getPreviewSize();
            previewWidth = current.width;
            previewHeight = current.height;
        }
        // 必须显式指定 NV21，否则有的机型给 YV12，解出来是倒的
        params.setPreviewFormat(ImageFormat.NV21);
        List<String> focusModes = params.getSupportedFocusModes();
        if (focusModes != null && focusModes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
            params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
        }
        try {
            camera.setParameters(params);
        } catch (RuntimeException ignored) {
            // 个别机型参数组合不被接受：保留默认参数，靠解码端容错
        }

        try {
            camera.setDisplayOrientation(displayOrientation(cameraId));
            camera.setPreviewDisplay(holder);
            camera.setPreviewCallback(this);
            camera.startPreview();
        } catch (Exception e) {
            stopCamera();
            fail("相机预览启动失败：" + e.getClass().getSimpleName());
        }
    }

    private void stopCamera() {
        if (camera == null) {
            return;
        }
        try {
            camera.setPreviewCallback(null);
            camera.stopPreview();
        } catch (Exception ignored) {
            // 已经停了或者从未启动
        }
        try {
            camera.release();
        } catch (Exception ignored) {
        }
        camera = null;
    }

    private Camera.Size choosePreviewSize(List<Camera.Size> sizes) {
        if (sizes == null || sizes.isEmpty()) {
            return null;
        }
        Camera.Size best = null;
        for (Camera.Size size : sizes) {
            if (size.width < 640) {
                continue;
            }
            if (size.width * size.height > MAX_PREVIEW_PIXELS) {
                continue;
            }
            if (best == null || size.width * size.height > best.width * best.height) {
                best = size;
            }
        }
        if (best != null) {
            return best;
        }
        // 没有达标尺寸就给最小的，至少能预览
        for (Camera.Size size : sizes) {
            if (best == null || size.width * size.height < best.width * best.height) {
                best = size;
            }
        }
        return best;
    }

    private int displayOrientation(int id) {
        Camera.CameraInfo info = new Camera.CameraInfo();
        Camera.getCameraInfo(id, info);
        int rotation = getWindowManager().getDefaultDisplay().getRotation();
        int degrees = 0;
        switch (rotation) {
            case Surface.ROTATION_90:
                degrees = 90;
                break;
            case Surface.ROTATION_180:
                degrees = 180;
                break;
            case Surface.ROTATION_270:
                degrees = 270;
                break;
            default:
                degrees = 0;
                break;
        }
        int result;
        if (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT) {
            result = (info.orientation + degrees) % 360;
            result = (360 - result) % 360;
        } else {
            result = (info.orientation - degrees + 360) % 360;
        }
        return result;
    }

    // ------------------------------------------------------------------
    // 预览帧 → 解码
    // ------------------------------------------------------------------

    @Override
    public void onPreviewFrame(byte[] data, Camera cam) {
        if (handled || data == null || previewWidth <= 0 || previewHeight <= 0) {
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastDecodeMs < MIN_DECODE_GAP_MS) {
            return;
        }
        if (!decoding.compareAndSet(false, true)) {
            return;   // 上一帧还在解，跳过这一帧，绝不排队
        }
        lastDecodeMs = now;

        // 相机复用同一块 byte[]，解码期间内容会被覆盖：必须整块拷走。
        // 帧大小 = w*h*1.5（NV21），1280x720 时约 1.3MB，所以只拷"即将解码的这一帧"。
        final byte[] frame = new byte[data.length];
        System.arraycopy(data, 0, frame, 0, data.length);
        final int w = previewWidth;
        final int h = previewHeight;

        try {
            worker.execute(() -> {
                String text = null;
                try {
                    text = decoder.decodeNv21(frame, w, h);
                } catch (Throwable ignored) {
                    // 解码异常等价于"这帧没读到"
                } finally {
                    decoding.set(false);
                }
                if (text != null) {
                    onDecoded(text);
                }
            });
        } catch (Exception e) {
            decoding.set(false);
        }
    }

    private void onDecoded(final String raw) {
        final PairPayload payload = PairPayload.parse(raw);
        main.post(() -> {
            if (handled) {
                return;
            }
            if (!payload.ok) {
                setHint("扫到了，但不是小栖配对码：" + payload.error);
                return;
            }
            handled = true;
            Intent data = new Intent();
            data.putExtra(EXTRA_BASE, payload.base);
            data.putExtra(EXTRA_TOKEN, payload.token);
            data.putExtra(EXTRA_RAW, raw);
            setResult(RESULT_OK, data);
            Toast.makeText(this, "配对码已识别", Toast.LENGTH_SHORT).show();
            finish();
        });
    }

    // ------------------------------------------------------------------
    // SurfaceHolder.Callback
    // ------------------------------------------------------------------

    @Override
    public void surfaceCreated(SurfaceHolder h) {
        surfaceReady = true;
        if (hasCameraPermission()) {
            startCamera();
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder h, int format, int width, int height) {
        // 预览尺寸由相机参数决定，这里不需要额外处理
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder h) {
        surfaceReady = false;
        stopCamera();
    }
}
