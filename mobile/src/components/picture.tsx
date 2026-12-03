/**
 * Card pictures: <CardPicture> shows one with the label areas covered
 * (question) or outlined (answer); <PictureEditor> picks a picture from the
 * gallery or the camera and lets the user draw those areas with a finger.
 */
import Feather from '@expo/vector-icons/Feather';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { Muted } from './ui';
import type { PictureDraft } from '@/lib/db';
import { keepPicture, type Mask } from '@/lib/picture';
import { useSettings } from '@/lib/settings';

/** Width / height of a picture, once it is known. */
function useRatio(uri: string | null) {
  const [ratio, setRatio] = useState<number | null>(null);
  useEffect(() => {
    setRatio(null);
    if (!uri) return;
    let live = true;
    Image.getSize(uri, (w, h) => { if (live && w && h) setRatio(w / h); }, () => { if (live) setRatio(4 / 3); });
    return () => { live = false; };
  }, [uri]);
  return ratio;
}

/** The largest box with the picture's proportions that fits the available width and maxHeight. */
function useBox(ratio: number | null, maxHeight: number) {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);
  if (!ratio || !width) return { onLayout, box: null };
  const w = Math.min(width, maxHeight * ratio);
  return { onLayout, box: { width: w, height: w / ratio } };
}

const pct = (v: number) => `${v * 100}%` as const;
const place = (m: Mask) => ({ left: pct(m[0]), top: pct(m[1]), width: pct(m[2]), height: pct(m[3]) });

export function CardPicture({ uri, masks, covered, maxHeight = 320 }: {
  uri: string | null; masks: Mask[]; /** true = question side (labels covered) */ covered: boolean; maxHeight?: number;
}) {
  const { colors, t } = useSettings();
  const ratio = useRatio(uri);
  const { onLayout, box } = useBox(ratio, maxHeight);
  if (!uri) return <Muted style={{ fontSize: 13, textAlign: 'center' }}>{t('pic.offline')}</Muted>;
  return (
    <View onLayout={onLayout} style={{ alignSelf: 'stretch', alignItems: 'center' }}>
      {box ? (
        <View style={[st.frame, box]}>
          <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" />
          {masks.map((m, i) => (
            <View
              key={i}
              style={[st.mask, place(m), covered
                ? { backgroundColor: colors.fg, borderColor: colors.bg, borderWidth: 1.5 }
                : { borderColor: colors.fg, borderWidth: 1.5, borderStyle: 'dashed' }]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Picture of a card being added / edited. value null = no picture. */
export function PictureEditor({ value, uri, onChange, onDrawing, fixed }: {
  value: PictureDraft; /** what to show: the local copy or the server file */ uri: string | null;
  onChange: (v: PictureDraft) => void; /** true while a box is being drawn (disable the screen's scrolling) */ onDrawing?: (on: boolean) => void;
  /** The picture is given (AI import): only the boxes can be changed. */ fixed?: boolean;
}) {
  const { colors, t } = useSettings();
  const ratio = useRatio(uri);
  const { onLayout, box } = useBox(ratio, 420);
  const [live, setLive] = useState<Mask | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = async (camera: boolean) => {
    setError(null);
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return setError(t('pic.noCamera'));
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, quality: 0.8 };
    const res = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (res.canceled || !res.assets[0]) return;
    try {
      onChange({ local: keepPicture(res.assets[0].uri), image: value?.image ?? null, dirty: true, masks: [] });
    } catch (e) {
      setError(String(e));
    }
  };

  // Drawing: coordinates relative to the picture, from where the finger went down.
  const state = useRef({ start: [0, 0] as [number, number], box: { width: 1, height: 1 }, value, onChange, onDrawing });
  state.current.value = value;
  state.current.onChange = onChange;
  state.current.onDrawing = onDrawing;
  if (box) state.current.box = box;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const rect = (a: [number, number], b: [number, number]): Mask =>
    [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const { width, height } = state.current.box;
        state.current.start = [clamp(e.nativeEvent.locationX / width), clamp(e.nativeEvent.locationY / height)];
        state.current.onDrawing?.(true);
      },
      onPanResponderMove: (_, g) => {
        const { start, box: b } = state.current;
        setLive(rect(start, [clamp(start[0] + g.dx / b.width), clamp(start[1] + g.dy / b.height)]));
      },
      onPanResponderRelease: (_, g) => {
        const { start, box: b, value: v } = state.current;
        const m = rect(start, [clamp(start[0] + g.dx / b.width), clamp(start[1] + g.dy / b.height)]);
        setLive(null);
        state.current.onDrawing?.(false);
        if (v && m[2] > 0.015 && m[3] > 0.015) state.current.onChange({ ...v, masks: [...v.masks, m.map((n) => Math.round(n * 10000) / 10000) as Mask] });
      },
      onPanResponderTerminate: () => { setLive(null); state.current.onDrawing?.(false); },
    }),
  ).current;

  if (!value) {
    return (
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pressable onPress={() => void pick(false)} style={[st.add, { borderColor: colors.muted }]}>
            <Feather name="image" size={18} color={colors.fg} />
            <Text style={{ color: colors.fg, fontWeight: '500', fontSize: 15 }}>{t('pic.gallery')}</Text>
          </Pressable>
          <Pressable onPress={() => void pick(true)} style={[st.add, { borderColor: colors.muted }]}>
            <Feather name="camera" size={18} color={colors.fg} />
            <Text style={{ color: colors.fg, fontWeight: '500', fontSize: 15 }}>{t('pic.camera')}</Text>
          </Pressable>
        </View>
        {error ? <Text style={{ color: colors.fg, fontSize: 13 }}>{error}</Text> : null}
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <View onLayout={onLayout} style={{ alignItems: 'flex-start' }}>
        {box && uri ? (
          <View style={[st.frame, box, { borderColor: colors.line, borderWidth: 1 }]} {...responder.panHandlers}>
            <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" />
            {value.masks.map((m, i) => (
              // A tap on a box removes it (the box answers the touch before the drawing area does).
              <Pressable
                key={i}
                onPress={() => onChange({ ...value, masks: value.masks.filter((_, j) => j !== i) })}
                style={[st.mask, place(m), { backgroundColor: 'rgba(17,17,17,0.8)', borderColor: '#111', borderWidth: 2 }]}
              />
            ))}
            {live ? <View pointerEvents="none" style={[st.mask, place(live), { backgroundColor: 'rgba(17,17,17,0.35)', borderColor: '#111', borderWidth: 2, borderStyle: 'dashed' }]} /> : null}
          </View>
        ) : null}
      </View>
      <Muted style={{ fontSize: 13, lineHeight: 18 }}>{t('pic.help')}</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {fixed ? null : <SmallButton title={t('pic.replace')} onPress={() => void pick(false)} />}
        <SmallButton title={t('pic.clear')} onPress={() => onChange({ ...value, masks: [] })} disabled={!value.masks.length} />
        {fixed ? null : <SmallButton title={t('pic.remove')} onPress={() => onChange(null)} />}
      </View>
      {error ? <Text style={{ color: colors.fg, fontSize: 13 }}>{error}</Text> : null}
    </View>
  );
}

function SmallButton({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useSettings();
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[st.small, { borderColor: colors.line, backgroundColor: colors.soft, opacity: disabled ? 0.4 : 1 }]}>
      <Text style={{ color: colors.fg, fontSize: 14, fontWeight: '500' }}>{title}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  frame: { borderRadius: 12, overflow: 'hidden', backgroundColor: '#fff' },
  mask: { position: 'absolute', borderRadius: 5 },
  add: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderStyle: 'dashed', borderRadius: 18, paddingVertical: 16 },
  small: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
});
