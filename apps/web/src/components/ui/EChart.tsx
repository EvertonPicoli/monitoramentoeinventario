import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import { useTheme } from '@/contexts/ThemeContext';

interface EChartProps {
  option: echarts.EChartsOption;
  height?: number | string;
  className?: string;
}

export function EChart({ option, height = 280, className }: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, theme === 'dark' ? 'dark' : undefined);
    chartRef.current = instance;

    const observer = new ResizeObserver(() => {
      instance.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, [theme]);

  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.setOption(
      {
        animation: false,
        backgroundColor: 'transparent',
        textStyle: {
          fontFamily: 'Inter, system-ui, sans-serif',
        },
        ...option,
      },
      { notMerge: false, lazyUpdate: true }
    );
  }, [option, theme]);

  return (
    <div
      ref={containerRef}
      style={{ height: typeof height === 'number' ? `${height}px` : height, width: '100%' }}
      className={className}
    />
  );
}
