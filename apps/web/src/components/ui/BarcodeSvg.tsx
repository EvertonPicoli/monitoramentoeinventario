// Gerador vetorial puro SVG de código de barras Code 39 (zero dependências externas).
// Compatível com leitores ópticos USB/Bluetooth e impressão térmica/laser de alta nitidez.
const CODE39_MAP: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
};

interface BarcodeSvgProps {
  value: string;
  height?: number;
  className?: string;
}

export function buildCode39Bars(rawValue: string): { bars: Array<{ x: number; w: number }>; width: number } {
  const sanitized = (rawValue || '')
    .toUpperCase()
    .replace(/[^0-9A-Z\-.$ /+%]/g, '')
    .trim();

  const encoded = `*${sanitized || '000000'}*`;
  const narrow = 2;
  const wide = 5;
  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 10; // quiet zone inicial

  for (let c = 0; c < encoded.length; c++) {
    const pattern = CODE39_MAP[encoded[c]] || CODE39_MAP['0'];
    for (let i = 0; i < pattern.length; i++) {
      const w = pattern[i] === 'w' ? wide : narrow;
      if (i % 2 === 0) {
        bars.push({ x: cursor, w });
      }
      cursor += w;
    }
    cursor += narrow; // espaço entre caracteres
  }

  return { bars, width: cursor + 10 };
}

export function BarcodeSvg({ value, height = 48, className }: BarcodeSvgProps) {
  const { bars, width } = buildCode39Bars(value);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height={height}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Código de barras ${value}`}
      className={className}
    >
      <rect x="0" y="0" width={width} height={height} fill="#ffffff" />
      {bars.map((bar, idx) => (
        <rect key={idx} x={bar.x} y={0} width={bar.w} height={height} fill="#000000" />
      ))}
    </svg>
  );
}
