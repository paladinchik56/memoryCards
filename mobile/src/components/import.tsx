/** Small pieces shared by the AI import screens (src/app/import/). */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ApiError, type DraftKind } from '@/lib/api';
import type { Key, T } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';

export const KINDS: DraftKind[] = ['definition', 'formula', 'command', 'picture'];

/** Text of an import error code (the server's imp_err_* codes). */
export function importError(t: T, e: unknown): string {
  const code = e instanceof ApiError ? (e.status === 0 ? 'network' : e.code) : typeof e === 'string' ? e : 'internal';
  const key = `imp.err.${code}` as Key;
  const text = t(key);
  return text === key ? t('imp.err.internal') : text;
}

/** ● definition, ○ formula, ◆ command, □ picture — like on the website. */
export function KindMark({ kind, size = 9 }: { kind: DraftKind; size?: number }) {
  const { colors } = useSettings();
  const base = { width: size, height: size };
  if (kind === 'definition') return <View style={[base, { borderRadius: size, backgroundColor: colors.fg }]} />;
  if (kind === 'formula') return <View style={[base, { borderRadius: size, borderWidth: 2, borderColor: colors.fg }]} />;
  if (kind === 'command') return <View style={[{ width: size - 1, height: size - 1, backgroundColor: colors.fg, transform: [{ rotate: '45deg' }] }]} />;
  return <View style={[base, { borderRadius: 2, borderWidth: 2, borderColor: colors.fg }]} />;
}

/** Shown only when the AI is not sure: three bars, the weaker the fewer are filled. */
export function Confidence({ level }: { level: 'high' | 'medium' | 'low' }) {
  const { colors } = useSettings();
  if (level === 'high') return null;
  const filled = level === 'medium' ? 2 : 1;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
      {[5, 8, 11].map((h, i) => <View key={h} style={{ width: 3, height: h, borderRadius: 1, backgroundColor: colors.fg, opacity: i < filled ? 1 : 0.25 }} />)}
    </View>
  );
}

export function Badge({ title }: { title: string }) {
  const { colors } = useSettings();
  return (
    <View style={{ borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1, backgroundColor: colors.fg }}>
      <Text style={{ color: colors.bg, fontSize: 11, fontWeight: '600' }}>{title}</Text>
    </View>
  );
}

export function SmallPill({ title, onPress, disabled, active }: { title: string; onPress: () => void; disabled?: boolean; active?: boolean }) {
  const { colors } = useSettings();
  return (
    <Pressable
      onPress={onPress} disabled={disabled} hitSlop={4}
      style={({ pressed }) => [st.small, active ? { backgroundColor: colors.fg, borderColor: colors.fg } : { borderColor: colors.line },
        { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}
    >
      <Text style={{ color: active ? colors.bg : colors.fg, fontSize: 14, fontWeight: '500' }}>{title}</Text>
    </Pressable>
  );
}

/** Yellow boxes over a page picture, as fractions of its size. */
export function Highlights({ boxes, label, dim }: { boxes: number[][]; label?: string; dim?: boolean }) {
  return (
    <>
      {boxes.map((b, i) => (
        <View
          key={i} pointerEvents="none"
          style={[st.hl, { left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${b[2] * 100}%`, height: `${b[3] * 100}%` },
            dim ? { backgroundColor: 'rgba(255,214,0,0.1)', borderColor: 'rgba(212,168,0,0.5)', borderStyle: 'dashed', borderWidth: 1 } : null]}
        >
          {label && i === 0 ? <Text style={st.hlLabel}>{label}</Text> : null}
        </View>
      ))}
    </>
  );
}

const st = StyleSheet.create({
  small: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, alignItems: 'center' },
  hl: { position: 'absolute', backgroundColor: 'rgba(255,214,0,0.35)', borderColor: '#d4a800', borderWidth: 2, borderRadius: 3 },
  hlLabel: { position: 'absolute', right: -10, top: -10, fontSize: 10, fontWeight: '700', color: '#fff', backgroundColor: '#111', borderRadius: 8, overflow: 'hidden', paddingHorizontal: 5, paddingVertical: 1 },
});
