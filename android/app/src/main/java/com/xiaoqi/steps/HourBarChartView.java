package com.xiaoqi.steps;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.view.View;

/**
 * 24 小时柱状图（自绘），版式照抄系统「使用统计」页：
 *
 * <ul>
 *   <li>右侧标尺：0 / 30 分钟 / 60 分钟三条水平虚线（每小时最多 60 分钟，所以刻度固定）</li>
 *   <li>纵向 6 小时一条竖虚线，底部标 0 / 6 / 12 / 18 时</li>
 *   <li>每根柱子 = 那一个小时的总使用分钟数，点一下能看这一小时的各应用明细</li>
 * </ul>
 *
 * <p>为什么刻度固定 60 分钟：如果按「当天最大值」自适应，看柱子的高低就没法跨小时比较，
 * 也不符合用户给的参考图。1 小时物理上最多 60 分钟，所以 60 就是天然上限。
 */
final class HourBarChartView extends View {

    private static final int HOURS = 24;
    /** 顶部留白 */
    private static final int TOP_DP = 8;
    /** 底部留白（放 0/6/12/18 的小时标签） */
    private static final int BOTTOM_DP = 18;
    /** 右侧留给「60 分钟 / 30 分钟 / 0」文字 */
    private static final int RIGHT_DP = 46;
    /** Y 轴满格分钟数 */
    private static final int FULL_SCALE_MINUTES = 60;

    private final Paint barPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ghostPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint gridPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint baselinePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint labelPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();

    private long[] minutes = new long[HOURS];
    private int currentHour = 0;
    private int selectedHour = -1;
    private OnHourClickListener listener;

    /** 点柱子的回调（只回传被点的小时序号 0~23） */
    interface OnHourClickListener {
        void onHourClick(int hour);
    }

    HourBarChartView(Context context) {
        super(context);
        barPaint.setColor(Ui.GREEN_DEEP);
        ghostPaint.setColor(0xFF28313B);
        gridPaint.setColor(0x402A3542);
        gridPaint.setPathEffect(new DashPathEffect(
                new float[]{Ui.dp(context, 2.5f), Ui.dp(context, 3f)}, 0f));
        baselinePaint.setColor(0x552A3542);
        labelPaint.setColor(Ui.DIM_2);
        labelPaint.setTextSize(9 * getResources().getDisplayMetrics().scaledDensity);
        labelPaint.setTextAlign(Paint.Align.CENTER);
        setClickable(true);
    }

    /** @param hourlyMinutes 长度 24 的数组；@param currentHour 当前小时（0~23） */
    void setData(long[] hourlyMinutes, int currentHour) {
        long[] next = new long[HOURS];
        if (hourlyMinutes != null) {
            System.arraycopy(hourlyMinutes, 0, next, 0,
                    Math.min(hourlyMinutes.length, HOURS));
        }
        this.minutes = next;
        this.currentHour = Math.max(0, Math.min(HOURS - 1, currentHour));
        invalidate();
    }

    void setOnHourClickListener(OnHourClickListener listener) {
        this.listener = listener;
    }

    void setSelectedHour(int hour) {
        this.selectedHour = (hour < 0 || hour >= HOURS) ? -1 : hour;
        invalidate();
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (event.getAction() == MotionEvent.ACTION_UP) {
            float plotWidth = getWidth() - Ui.dp(getContext(), RIGHT_DP);
            if (plotWidth > 0 && event.getX() <= plotWidth) {
                int hour = (int) (event.getX() / (plotWidth / (float) HOURS));
                hour = Math.max(0, Math.min(HOURS - 1, hour));
                if (hour <= currentHour) {
                    selectedHour = hour;
                    invalidate();
                    if (listener != null) {
                        listener.onHourClick(hour);
                    }
                    performClick();
                    return true;
                }
            }
        }
        return super.onTouchEvent(event);
    }

    @Override
    public boolean performClick() {
        return super.performClick();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int width = getWidth();
        int height = getHeight();
        if (width <= 0 || height <= 0) {
            return;
        }
        Context context = getContext();
        float rightLabel = Ui.dp(context, RIGHT_DP);
        float plotWidth = width - rightLabel;
        float top = Ui.dp(context, TOP_DP);
        float bottom = height - Ui.dp(context, BOTTOM_DP);
        float usable = bottom - top;
        if (plotWidth <= 0 || usable <= 0) {
            return;
        }

        float slot = plotWidth / (float) HOURS;
        float rightTextX = width - Ui.dp(context, 1);

        // ── 水平虚线 + 右侧刻度（60 / 30 / 0 分钟）──
        int[] levels = new int[]{FULL_SCALE_MINUTES, FULL_SCALE_MINUTES / 2, 0};
        labelPaint.setTextAlign(Paint.Align.RIGHT);
        for (int level : levels) {
            float y = bottom - (level / (float) FULL_SCALE_MINUTES) * usable;
            canvas.drawLine(0f, y, plotWidth, y, gridPaint);
            String text = level == 0 ? "0" : (level + " 分钟");
            // 文字基线放在刻度线上方一点：60 分钟那条线贴着顶，往下压几 dp 才不会被裁
            float offset = level == FULL_SCALE_MINUTES ? 9f : 3f;
            canvas.drawText(text, rightTextX, y + Ui.dp(context, offset), labelPaint);
        }

        // ── 纵向 6 小时分割虚线 ──
        for (int hour = 0; hour <= HOURS; hour += 6) {
            float x = Math.min(hour * slot, plotWidth);
            canvas.drawLine(x, top, x, bottom, gridPaint);
        }

        // ── 柱子 ──
        float barWidth = slot * 0.62f;
        float radius = Math.min(barWidth / 2f, Ui.dp(context, 2.5f));
        Paint.Align center = Paint.Align.CENTER;
        for (int i = 0; i < HOURS; i++) {
            float left = i * slot + (slot - barWidth) / 2f;
            float right = left + barWidth;
            if (i > currentHour) {
                // 未来小时：2dp 灰条占位，让人看出「今天到几点为止」
                float ghost = Ui.dp(context, 2);
                rect.set(left, bottom - ghost, right, bottom);
                canvas.drawRoundRect(rect, radius, radius, ghostPaint);
                continue;
            }
            long value = Math.min(minutes[i], FULL_SCALE_MINUTES);
            if (value <= 0) {
                continue;
            }
            float barHeight = Math.max((value / (float) FULL_SCALE_MINUTES) * usable,
                    Ui.dp(context, 2));
            rect.set(left, bottom - barHeight, right, bottom);
            barPaint.setColor(i == selectedHour ? Ui.GREEN : Ui.GREEN_DEEP);
            canvas.drawRoundRect(rect, radius, radius, barPaint);
        }
        barPaint.setColor(Ui.GREEN_DEEP);

        // ── 底部标签：0 / 6 / 12 / 18 时 ──
        labelPaint.setTextAlign(center);
        float labelY = height - Ui.dp(context, 4);
        float half = labelPaint.measureText("18 时") / 2f;
        for (int hour = 0; hour < HOURS; hour += 6) {
            float x = Math.max(half, Math.min(hour * slot, plotWidth - half));
            canvas.drawText(hour + " 时", x, labelY, labelPaint);
        }
    }
}
