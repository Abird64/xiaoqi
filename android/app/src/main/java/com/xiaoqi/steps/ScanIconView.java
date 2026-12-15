package com.xiaoqi.steps;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.View;

/**
 * 首页右上角的扫码图标 —— 纯 Canvas 自绘，不引入任何图片资源。
 *
 * <p>项目约定是"零第三方依赖、资源目录只有一个图标"，所以图标也走代码：
 * 四个取景角 + 一条扫描线，颜色和圆角跟 {@link Ui} 的卡片体系保持一致。</p>
 */
final class ScanIconView extends View {

    private static final int BG_NORMAL = 0xFF232B35;
    private static final int BG_PRESSED = 0xFF2E3A46;
    private static final int BORDER = 0xFF333F4C;
    private static final int GLYPH = 0xFF5FD3A6;

    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint glyph = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();

    ScanIconView(Context context) {
        super(context);
        setClickable(true);
        setFocusable(true);
        setContentDescription("扫码配对");
        border.setStyle(Paint.Style.STROKE);
        glyph.setStyle(Paint.Style.STROKE);
    }

    @Override
    protected void drawableStateChanged() {
        super.drawableStateChanged();
        invalidate();   // 按下时换底色，给一点触感反馈
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float w = getWidth();
        float h = getHeight();
        float stroke = w * 0.022f;
        float radius = w * 0.30f;

        rect.set(0, 0, w, h);
        fill.setColor(isPressed() ? BG_PRESSED : BG_NORMAL);
        canvas.drawRoundRect(rect, radius, radius, fill);

        border.setStrokeWidth(stroke);
        border.setColor(BORDER);
        rect.inset(stroke / 2f, stroke / 2f);
        canvas.drawRoundRect(rect, radius, radius, border);

        // 取景框四角
        glyph.setStrokeWidth(w * 0.055f);
        glyph.setColor(GLYPH);
        float inset = w * 0.27f;
        float arm = w * 0.14f;
        float left = inset;
        float top = inset;
        float right = w - inset;
        float bottom = h - inset;

        canvas.drawLine(left, top, left + arm, top, glyph);
        canvas.drawLine(left, top, left, top + arm, glyph);

        canvas.drawLine(right - arm, top, right, top, glyph);
        canvas.drawLine(right, top, right, top + arm, glyph);

        canvas.drawLine(left, bottom - arm, left, bottom, glyph);
        canvas.drawLine(left, bottom, left + arm, bottom, glyph);

        canvas.drawLine(right - arm, bottom, right, bottom, glyph);
        canvas.drawLine(right, bottom - arm, right, bottom, glyph);

        // 扫描线
        float mid = h / 2f;
        canvas.drawLine(left + w * 0.04f, mid, right - w * 0.04f, mid, glyph);
    }
}
