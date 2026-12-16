import { Color } from "three";

export const theme = {
  forwarded: new Color("#2451eb"),
  dropped: new Color("#e13938"),
  audit: new Color("#e98b0d"),
  error: new Color("#923bd2"),
};

const verdicts = [theme.forwarded, theme.dropped, theme.audit, theme.error];

export function verdictCssColor(i: number): string {
  return `#${verdicts[i]!.getHexString()}`;
}

export function verdictColor(_f: number, d: number, a: number, e: number, out: Color): Color {
  return out.copy(d ? theme.dropped : e ? theme.error : a ? theme.audit : theme.forwarded);
}
