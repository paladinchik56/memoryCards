/**
 * The study card: tap to flip. Until the card has been turned over once, the
 * buttons are "in fog" and swipes do nothing; after that (also when it is
 * turned back) swipe right = right, left = wrong, down = remove from the blitz
 * (only with onRemove), or use the buttons. Shared by the blitz and topic study.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { MathText } from './math-text';
import { CardPicture } from './picture';
import type { Mask } from '@/lib/picture';
import { Muted, Pill } from './ui';
import { useSettings } from '@/lib/settings';

const SWIPE = 110;

export function FlashCard({ cardKey, question, answer, picture, onAnswer, onRemove }: {
  cardKey: string; question: string; answer: string; onAnswer: (correct: boolean) => void;
  /** Picture card: shown on both sides, the masked areas covered on the question. */
  picture?: { uri: string | null; masks: Mask[] } | null;
  /** Swipe down removes the card from the blitz (the button lives on the screen). */ onRemove?: () => void;
}) {
  const { colors, t } = useSettings();
  const { width, height } = useWindowDimensions();
  const [flipped, setFlipped] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const pan = useRef(new Animated.ValueXY()).current;
  const busy = useRef(false);

  // A new card: front side, back in the middle.
  useEffect(() => {
    setFlipped(false);
    setRevealed(false);
    pan.setValue({ x: 0, y: 0 });
    busy.current = false;
  }, [cardKey, pan]);

  const flip = () => {
    setFlipped((f) => !f);
    setRevealed(true);
  };

  const fly = (to: { x: number; y: number }, done: () => void) => {
    if (busy.current) return;
    busy.current = true;
    Animated.timing(pan, { toValue: to, duration: 180, useNativeDriver: true }).start(done);
  };
  const flyOut = (correct: boolean) => fly({ x: (correct ? 1 : -1) * width * 1.3, y: 0 }, () => onAnswer(correct));
  const drop = () => { if (onRemove) fly({ x: 0, y: height }, onRemove); };

  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;
  const canDropRef = useRef(!!onRemove);
  canDropRef.current = !!onRemove;
  const flyRef = useRef(flyOut);
  flyRef.current = flyOut;
  const dropRef = useRef(drop);
  dropRef.current = drop;
  const isDown = (g: { dx: number; dy: number }) => canDropRef.current && g.dy > 0 && g.dy > Math.abs(g.dx);

  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => revealedRef.current
        && ((Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy)) || (g.dy > 8 && isDown(g))),
      onPanResponderMove: (_, g) => pan.setValue({ x: g.dx, y: isDown(g) ? g.dy : g.dy * 0.2 }),
      onPanResponderRelease: (_, g) => {
        if (Math.abs(g.dx) > SWIPE && Math.abs(g.dx) > Math.abs(g.dy)) flyRef.current(g.dx > 0);
        else if (isDown(g) && g.dy > SWIPE) dropRef.current();
        else Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: true }).start();
      },
      onPanResponderTerminate: () => Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: true }).start(),
    }),
  ).current;

  const fog = { opacity: revealed ? 1 : 0.3 };
  const rotate = pan.x.interpolate({ inputRange: [-width, 0, width], outputRange: ['-12deg', '0deg', '12deg'] });
  const rightOpacity = pan.x.interpolate({ inputRange: [0, SWIPE], outputRange: [0, 1], extrapolate: 'clamp' });
  const wrongOpacity = pan.x.interpolate({ inputRange: [-SWIPE, 0], outputRange: [1, 0], extrapolate: 'clamp' });

  return (
    <>
      <View style={st.area}>
        <Animated.View
          {...responder.panHandlers}
          style={[st.card, { backgroundColor: colors.bg, borderColor: colors.line, transform: [{ translateX: pan.x }, { translateY: pan.y }, { rotate }] }]}
        >
          <Pressable style={st.inner} onPress={flip}>
            <Text style={[st.face, { color: colors.muted }]}>{(flipped ? t('blitz.answer') : t('blitz.question')).toUpperCase()}</Text>
            <ScrollView contentContainerStyle={st.textWrap}>
              {picture ? (
                <View style={{ gap: 14, alignItems: 'center' }}>
                  {(flipped ? answer : question) ? (
                    <MathText key={flipped ? 'a' : 'q'} text={flipped ? answer : question} style={{ ...st.text, fontSize: 19, lineHeight: 26 }} fontSize={19} />
                  ) : null}
                  <CardPicture key={flipped ? 'pa' : 'pq'} uri={picture.uri} masks={picture.masks} covered={!flipped} maxHeight={height * 0.42} />
                </View>
              ) : (
                <MathText key={flipped ? 'a' : 'q'} text={flipped ? answer : question} style={st.text} />
              )}
            </ScrollView>
            {!flipped ? <Muted style={{ fontSize: 13 }}>{t('blitz.tapToFlip')}</Muted> : null}
          </Pressable>
          <Animated.Text style={[st.stamp, st.stampRight, { color: colors.fg, borderColor: colors.fg, opacity: rightOpacity }]}>{t('blitz.right').toUpperCase()}</Animated.Text>
          <Animated.Text style={[st.stamp, st.stampWrong, { color: colors.fg, borderColor: colors.fg, opacity: wrongOpacity }]}>{t('blitz.wrong').toUpperCase()}</Animated.Text>
        </Animated.View>
      </View>
      {/* Foggy until the first flip; stays clear when the card is turned back. */}
      <View style={[st.buttons, fog]} pointerEvents={revealed ? 'auto' : 'none'}>
        <Pill title={t('blitz.wrong')} icon="arrow-left" ghost onPress={() => flyOut(false)} style={[st.btn, { flex: 1 }]} />
        <Pill title={t('blitz.right')} icon="arrow-right" iconRight onPress={() => flyOut(true)} style={[st.btn, { flex: 1 }]} />
      </View>
    </>
  );
}

const st = StyleSheet.create({
  area: { flex: 1, paddingHorizontal: 24, paddingTop: 20, paddingBottom: 12 },
  card: { flex: 1, borderWidth: 1, borderRadius: 32, overflow: 'hidden', elevation: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 20, shadowOffset: { width: 0, height: 8 } },
  inner: { flex: 1, paddingHorizontal: 28, paddingTop: 22, paddingBottom: 22, alignItems: 'center' },
  face: { fontSize: 12, fontWeight: '600', letterSpacing: 1 },
  textWrap: { flexGrow: 1, justifyContent: 'center', paddingVertical: 16 },
  text: { fontSize: 24, fontWeight: '600', textAlign: 'center', lineHeight: 32 },
  stamp: { position: 'absolute', top: 64, borderWidth: 2, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 3, fontWeight: '700', fontSize: 14 },
  stampRight: { left: 22, transform: [{ rotate: '-8deg' }] },
  stampWrong: { right: 22, transform: [{ rotate: '8deg' }] },
  buttons: { flexDirection: 'row', gap: 12, paddingHorizontal: 24, paddingBottom: 56 },
  btn: { paddingHorizontal: 12 },
});
