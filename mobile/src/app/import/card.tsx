/**
 * One suggested card (mockup screens 2, 3, 5, 6): take or not, type, source,
 * question and answer edited in place (saved automatically), formula
 * buttons, "Shorter" / "More precise" with the old answer crossed out until
 * "Take", "As the AI proposed". ← → or a swipe go to the next card.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, KeyboardAvoidingView, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';

import { importError, KindMark, KINDS, SmallPill } from '@/components/import';
import { PictureEditor } from '@/components/picture';
import { Checkbox, ChoiceSheet } from '@/components/sheet';
import { Icon, Muted, Pill, Screen } from '@/components/ui';
import type { Draft, DraftKind, ImportJob, ImportPage } from '@/lib/api';
import type { Mask } from '@/lib/picture';
import { useSession } from '@/lib/session';
import { useSettings } from '@/lib/settings';

/** Formula buttons: they insert LaTeX at the cursor. */
const SNIPPETS: { label: string; tex: string }[] = [
  { label: 'Σ', tex: '\\(\\sum_{i=1}^{n} \\)' },
  { label: '√', tex: '\\(\\sqrt{x}\\)' },
  { label: 'x²', tex: '\\(x^{2}\\)' },
  { label: 'x₁', tex: '\\(x_{1}\\)' },
  { label: 'frac', tex: '\\(\\frac{a}{b}\\)' },
  { label: 'Ω', tex: '\\(\\Omega\\)' },
  { label: 'π', tex: '\\(\\pi\\)' },
];

type Job = ImportJob & { drafts: Draft[]; pages: ImportPage[] };

export default function ImportCard() {
  const { id, pos } = useLocalSearchParams<{ id: string; pos: string }>();
  const { colors, t } = useSettings();
  const { api, auth } = useSession();
  const [job, setJob] = useState<Job | null>(null);
  const [index, setIndex] = useState(0);
  const [question, setQuestion] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [asked, setAsked] = useState<'shorter' | 'precise'>('shorter');
  const [typing, setTyping] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const selection = useRef({ start: 0, end: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ pos: number; changes: Partial<Draft> } | null>(null);

  const d = job?.drafts[index] ?? null;

  useEffect(() => {
    if (!api) return;
    api.importJob(id).then((j) => {
      setJob(j);
      const i = j.drafts.findIndex((x) => String(x.position) === pos);
      setIndex(Math.max(0, i));
    }).catch((e) => Alert.alert(importError(t, e)));
  }, [api, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Coming back from the source viewer with another card.
  useEffect(() => {
    if (!job) return;
    const i = job.drafts.findIndex((x) => String(x.position) === pos);
    if (i >= 0 && i !== index) { void flush(); setIndex(i); }
  }, [pos]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (d) { setQuestion(d.question); setAnswerText(d.answer); }
  }, [d?.position]); // eslint-disable-line react-hooks/exhaustive-deps

  const replace = (next: Draft) => setJob((j) => j && { ...j, drafts: j.drafts.map((x) => (x.position === next.position ? next : x)) });

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (!p || !api) return;
    try {
      replace(await api.updateDraft(id, p.pos, p.changes));
    } catch (e) {
      Alert.alert(importError(t, e));
    }
  }, [api, id, t]);
  useEffect(() => () => { void flush(); }, [flush]);

  /** Local change now, server save a moment later (several edits = one request). */
  const change = (changes: Partial<Draft>, now = false) => {
    if (!d) return;
    replace({ ...d, ...changes });
    pending.current = { pos: d.position, changes: { ...(pending.current?.pos === d.position ? pending.current.changes : {}), ...changes } };
    if (timer.current) clearTimeout(timer.current);
    if (now) void flush(); else timer.current = setTimeout(() => void flush(), 700);
  };

  const go = (step: number) => {
    if (!job) return;
    const next = index + step;
    if (next < 0 || next >= job.drafts.length) return;
    void flush();
    setIndex(next);
  };
  const goRef = useRef(go);
  goRef.current = go;
  const swipe = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 40 && Math.abs(g.dx) > 2.5 * Math.abs(g.dy),
    onPanResponderRelease: (_, g) => { if (Math.abs(g.dx) > 70) goRef.current(g.dx < 0 ? 1 : -1); },
  })).current;

  const action = async (op: 'shorter' | 'precise' | 'take' | 'keep' | 'revert') => {
    if (!api || !d) return;
    await flush();
    setBusy(op);
    if (op === 'shorter' || op === 'precise') setAsked(op);
    try {
      const next = await api.draftAction(id, d.position, op);
      replace(next);
      setQuestion(next.question);
      setAnswerText(next.answer);
    } catch (e) {
      Alert.alert(importError(t, e));
    } finally {
      setBusy(null);
    }
  };

  const insert = (tex: string) => {
    const { start, end } = selection.current;
    const text = answerText.slice(0, start) + tex + answerText.slice(end);
    setAnswerText(text);
    change({ answer: text });
  };

  if (!job || !d) {
    return <Screen><View style={st.center}><ActivityIndicator color={colors.muted} /></View></Screen>;
  }

  const paged = job.kind === 'pdf' || job.kind === 'images';
  const page = job.pages.find((p) => p.number === d.page);
  const server = auth?.server.replace(/\/+$/, '') ?? '';
  const edited = d.question !== d.ai_question || d.answer !== d.ai_answer;
  const field = [st.field, { borderColor: colors.line, color: colors.fg }];
  const proposalLabel = asked === 'precise' ? t('imp.answerPrecise') : t('imp.answerShorter');

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={st.head}>
        <Pressable onPress={() => { void flush(); router.back(); }} hitSlop={12}><Icon name="chevron-left" size={26} /></Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={[st.headTitle, { color: colors.fg }]}>{t('imp.cardOf', { n: index + 1, total: job.drafts.length })}</Text>
          <Muted style={{ fontSize: 12 }} >{job.filename}</Muted>
        </View>
        {typing ? (
          <Pressable onPress={() => { setTyping(false); void flush(); }} hitSlop={12}>
            <Text style={{ color: colors.fg, fontWeight: '600', fontSize: 16 }}>{t('common.done')}</Text>
          </Pressable>
        ) : (
          <Pressable onPress={() => go(1)} hitSlop={12} disabled={index >= job.drafts.length - 1}>
            <Icon name="chevron-right" size={26} color={index >= job.drafts.length - 1 ? colors.line : colors.fg} />
          </Pressable>
        )}
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled" scrollEnabled={!drawing} {...swipe.panHandlers}>
          <View style={st.line}>
            <Pressable onPress={() => change({ selected: !d.selected }, true)} disabled={d.added} style={st.take}>
              <Checkbox on={d.selected && !d.added} />
              <Text style={{ color: colors.fg, fontSize: 15, fontWeight: '500' }}>{d.added ? t('imp.addedBadge') : t('imp.take')}</Text>
            </Pressable>
            <Pressable onPress={() => setChoosing(true)} style={[st.type, { borderColor: colors.line }]}>
              <KindMark kind={d.kind} size={8} />
              <Text style={{ color: colors.fg, fontSize: 14 }}>{t('imp.type', { kind: t(`imp.kind.${d.kind}`) })} ▾</Text>
            </Pressable>
          </View>

          {page ? (
            <Pressable
              onPress={() => router.push({ pathname: '/import/source', params: { id, page: String(page.number), pos: String(d.position) } })}
              style={[st.source, { borderColor: colors.line }]}
            >
              <View style={[st.sourceIcon, { borderColor: colors.line }]}>
                {page.image
                  ? <Image source={{ uri: `${server}/media/${page.image}` }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                  : <Icon name="align-left" size={18} color={colors.muted} />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.fg, fontWeight: '600', fontSize: 15 }}>{t('imp.source')}</Text>
                <Muted style={{ fontSize: 13 }} >
                  {t(paged ? 'imp.pageShort' : 'imp.fragmentShort', { n: page.number })}{page.title ? ` · «${page.title}»` : ''}
                </Muted>
              </View>
              <Icon name="chevron-right" size={18} color={colors.muted} />
            </Pressable>
          ) : null}

          <Text style={[st.label, { color: colors.muted }]}>{(d.image ? t('imp.questionPic') : t('imp.question')).toUpperCase()}</Text>
          {d.image ? (
            <View style={{ marginBottom: 12 }}>
              <PictureEditor
                fixed value={{ local: null, image: d.image, dirty: false, masks: d.masks as Mask[] }} uri={`${server}/media/${d.image}`}
                onChange={(v) => change({ masks: v?.masks ?? [] }, true)} onDrawing={setDrawing}
              />
            </View>
          ) : null}
          <TextInput
            style={[field, { minHeight: 52 }]} value={question} multiline placeholderTextColor={colors.muted}
            onFocus={() => setTyping(true)} onChangeText={(v) => { setQuestion(v); change({ question: v }); }}
          />

          {d.proposal ? (
            <>
              <Text style={[st.label, { color: colors.muted }]}>{proposalLabel.toUpperCase()}</Text>
              <View style={[st.diff, { borderColor: colors.line }]}>
                <Text style={{ color: colors.muted, textDecorationLine: 'line-through', padding: 12, backgroundColor: colors.soft, fontSize: 15 }}>{d.answer}</Text>
                <Text style={{ color: colors.fg, padding: 12, fontSize: 15 }}><Text style={{ fontWeight: '700' }}>{t('imp.ai')}: </Text>{d.proposal}</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <Pill title={t('imp.keepOld')} ghost onPress={() => void action('keep')} loading={busy === 'keep'} style={{ flex: 1, paddingVertical: 14 }} />
                <Pill title={t('imp.takeNew')} onPress={() => void action('take')} loading={busy === 'take'} style={{ flex: 1, paddingVertical: 14 }} />
              </View>
            </>
          ) : (
            <>
              <Text style={[st.label, { color: colors.muted }]}>{t('imp.answer').toUpperCase()}</Text>
              <TextInput
                style={[field, { minHeight: d.image ? 52 : 96 }]} value={answerText} multiline
                placeholder={d.image ? t('add.answerPic') : undefined} placeholderTextColor={colors.muted}
                onFocus={() => setTyping(true)} onSelectionChange={(e) => { selection.current = e.nativeEvent.selection; }}
                onChangeText={(v) => { setAnswerText(v); change({ answer: v }); }}
              />
              <View style={st.status}>
                <Muted style={{ fontSize: 13 }}>{t('imp.savedAuto')}</Muted>
                {edited ? <Pressable onPress={() => void action('revert')} hitSlop={8}><Muted style={{ fontSize: 13 }}>{t('imp.revert')}</Muted></Pressable> : null}
              </View>
              {typing ? (
                <View style={st.snippets}>
                  {SNIPPETS.map((s) => <SmallPill key={s.label} title={s.label === 'frac' ? t('imp.frac') : s.label} onPress={() => insert(s.tex)} />)}
                </View>
              ) : d.image && !d.answer ? null : (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  <Pill title={busy === 'shorter' ? t('imp.thinking') : `↻ ${t('imp.shorter')}`} ghost disabled={!!busy || !d.answer}
                    onPress={() => void action('shorter')} style={{ flex: 1, paddingVertical: 13 }} />
                  <Pill title={busy === 'precise' ? t('imp.thinking') : `↻ ${t('imp.precise')}`} ghost disabled={!!busy || !d.answer}
                    onPress={() => void action('precise')} style={{ flex: 1, paddingVertical: 13 }} />
                </View>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      {typing ? null : (
        <View style={st.nav}>
          <Pressable onPress={() => go(-1)} disabled={index === 0} hitSlop={8}><Muted style={{ fontSize: 13, opacity: index === 0 ? 0.4 : 1 }}>{t('imp.prev')}</Muted></Pressable>
          <Pressable onPress={() => go(1)} disabled={index >= job.drafts.length - 1} hitSlop={8}>
            <Muted style={{ fontSize: 13, opacity: index >= job.drafts.length - 1 ? 0.4 : 1 }}>{t('imp.next')}</Muted>
          </Pressable>
        </View>
      )}
      <ChoiceSheet<DraftKind>
        visible={choosing} title={t('imp.type', { kind: '' }).replace(/[:\s]+$/, '')} selected={d.kind} onClose={() => setChoosing(false)}
        choices={KINDS.filter((k) => k !== 'picture' || d.image).map((k) => ({ label: t(`imp.kind.${k}`), value: k }))}
        onPick={(k) => change({ kind: k }, true)}
      />
    </Screen>
  );
}

const st = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 56 },
  headTitle: { fontSize: 16, fontWeight: '600' },
  wrap: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 30 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  take: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  type: { flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 13 },
  source: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 12, marginTop: 14 },
  sourceIcon: { width: 56, height: 36, borderWidth: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: '#fff' },
  label: { fontSize: 12, fontWeight: '600', letterSpacing: 1, marginTop: 20, marginBottom: 8 },
  field: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12, fontSize: 16, textAlignVertical: 'top' },
  diff: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  status: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  snippets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  nav: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 24, paddingVertical: 10 },
});
