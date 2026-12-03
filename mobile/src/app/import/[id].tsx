/**
 * One import: progress while the server reads the file, then the list of
 * suggested cards (mockup screen 1): checkbox = take or not, type, question,
 * answer, page, AI confidence. Tap a row to open the card. Bottom: topic,
 * "into the blitz" and "Add N".
 */
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Confidence, importError, KindMark, KINDS } from '@/components/import';
import { Checkbox, ChoiceSheet } from '@/components/sheet';
import { Chip, Icon, Muted, Pill, Screen, Title, TopBar } from '@/components/ui';
import type { Draft, DraftKind, ImportJob } from '@/lib/api';
import { collections, type Collection } from '@/lib/db';
import { useSession } from '@/lib/session';
import { useSettings } from '@/lib/settings';

type Filter = 'all' | 'dup' | DraftKind;

export default function ImportJobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { colors, t } = useSettings();
  const { api, syncNow } = useSession();
  const [job, setJob] = useState<(ImportJob & { drafts: Draft[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [topics, setTopics] = useState<Collection[]>([]);
  const [topic, setTopic] = useState<string>('');
  const [blitz, setBlitz] = useState(true);
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState(false);
  const poll = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const j = await api.importJob(id);
      setJob(j);
      setError(null);
      if (j.status === 'pending' || j.status === 'running') poll.current = setTimeout(() => void load(), 2000);
    } catch (e) {
      setError(importError(t, e));
    }
  }, [api, id, t]);

  useFocusEffect(useCallback(() => {
    void load();
    void collections(db).then(setTopics);
    return () => { if (poll.current) clearTimeout(poll.current); };
  }, [load, db]));
  useEffect(() => { if (job?.target && !topic) setTopic(job.target); }, [job?.target]); // eslint-disable-line react-hooks/exhaustive-deps

  const drafts = job?.drafts ?? [];
  const shown = useMemo(() => drafts.filter((d) => filter === 'all' || (filter === 'dup' ? d.duplicate : d.kind === filter)), [drafts, filter]);
  const selected = drafts.filter((d) => d.selected && !d.added).length;
  const paged = job?.kind === 'pdf' || job?.kind === 'images';

  const toggle = async (d: Draft) => {
    if (!api || d.added) return;
    setJob((j) => j && { ...j, drafts: j.drafts.map((x) => (x.position === d.position ? { ...x, selected: !d.selected } : x)) });
    try {
      await api.updateDraft(id, d.position, { selected: !d.selected });
    } catch (e) {
      Alert.alert(importError(t, e));
      void load();
    }
  };

  const add = async () => {
    if (!api || !job) return;
    setAdding(true);
    try {
      const name = job.filename.replace(/\.[^.]+$/, '');
      const r = await api.addImported(id, topic, topic === 'new' ? name : '', blitz);
      await syncNow();
      Alert.alert(t('imp.addedN', { n: r.added }));
      if (r.collection) router.replace({ pathname: '/library/topic/[id]', params: { id: r.collection } });
      else void load();
    } catch (e) {
      Alert.alert(importError(t, e));
    } finally {
      setAdding(false);
    }
  };

  const remove = () => Alert.alert(t('imp.deleteConfirm'), undefined, [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('imp.delete'), style: 'destructive', onPress: () => { void api?.deleteImport(id).then(() => router.back()); } },
  ]);

  if (!job) {
    return (
      <Screen>
        <TopBar left="x" onLeft={() => router.back()} />
        <View style={st.center}>{error ? <Muted>{error}</Muted> : <ActivityIndicator color={colors.muted} />}</View>
      </Screen>
    );
  }

  if (job.status === 'pending' || job.status === 'running' || (job.status === 'failed' && !drafts.length)) {
    const running = job.status !== 'failed';
    const share = job.pages_total ? job.pages_done / job.pages_total : 0.03;
    return (
      <Screen edges={['top', 'bottom']}>
        <TopBar left="x" onLeft={() => router.back()} title={job.filename} />
        <View style={[st.center, { paddingHorizontal: 32, gap: 14 }]}>
          {running ? <ActivityIndicator color={colors.fg} size="large" /> : null}
          <Title style={{ fontSize: 26, textAlign: 'center' }}>{running ? t('imp.reading') : t('imp.failed')}</Title>
          {running ? (
            <>
              <View style={[st.bar, { backgroundColor: colors.soft }]}><View style={[st.barFill, { width: `${Math.max(3, share * 100)}%`, backgroundColor: colors.fg }]} /></View>
              <Muted style={{ textAlign: 'center' }}>{job.pages_total
                ? t('imp.progress', { done: job.pages_done, total: job.pages_total, cards: job.card_count }) : t('imp.preparing')}</Muted>
              <Muted style={{ fontSize: 13, textAlign: 'center' }}>{t('imp.progressHint')}</Muted>
            </>
          ) : (
            <>
              <Muted style={{ textAlign: 'center' }}>{importError(t, job.error)}</Muted>
              <Pill title={t('imp.tryAgain')} ghost onPress={() => router.back()} style={{ alignSelf: 'stretch', marginTop: 10 }} />
              <Pressable onPress={remove}><Muted>{t('imp.delete')}</Muted></Pressable>
            </>
          )}
        </View>
      </Screen>
    );
  }

  const counts = Object.fromEntries(KINDS.map((k) => [k, drafts.filter((d) => d.kind === k).length]));
  const dups = drafts.filter((d) => d.duplicate).length;
  const topicName = topic === 'new' ? job.filename.replace(/\.[^.]+$/, '') : topics.find((c) => c.uuid === topic)?.name ?? t('add.noTopic');

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={st.head}>
        <Pressable onPress={() => router.back()} hitSlop={12}><Icon name="x" size={24} /></Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={[st.headTitle, { color: colors.fg }]} numberOfLines={1}>{job.filename}</Text>
          <Muted style={{ fontSize: 12 }}>{t('imp.selectedN', { n: drafts.length, m: selected })}</Muted>
        </View>
        <Pressable onPress={remove} hitSlop={12}><Icon name="trash-2" size={20} color={colors.muted} /></Pressable>
      </View>
      {job.status === 'failed' ? <Muted style={{ paddingHorizontal: 20, fontSize: 13 }}>{t('imp.partial')} {importError(t, job.error)}</Muted> : null}
      {!drafts.length ? <View style={st.center}><Muted>{t('imp.nothing')}</Muted></View> : (
        <>
          <View style={st.filters}>
            <Chip title={`${t('imp.all')} ${drafts.length}`} active={filter === 'all'} onPress={() => setFilter('all')} />
            {KINDS.filter((k) => counts[k]).map((k) => (
              <Pressable key={k} onPress={() => setFilter(k)}
                style={[st.kindChip, filter === k ? { backgroundColor: colors.soft, borderColor: colors.fg } : { borderColor: colors.line }]}>
                <KindMark kind={k} /><Text style={{ color: colors.fg, fontSize: 13, fontWeight: '500' }}>{counts[k]}</Text>
              </Pressable>
            ))}
            {dups ? <Chip title={`${t('imp.dups')} ${dups}`} active={filter === 'dup'} onPress={() => setFilter('dup')} /> : null}
          </View>
          <FlatList
            data={shown} keyExtractor={(d) => String(d.position)} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20 }}
            renderItem={({ item: d }) => {
              const off = !d.selected || d.added;
              return (
                <Pressable
                  onPress={() => router.push({ pathname: '/import/card', params: { id, pos: String(d.position) } })}
                  style={({ pressed }) => [st.row, { borderBottomColor: colors.line, opacity: pressed ? 0.6 : 1 }]}
                >
                  <Pressable onPress={() => void toggle(d)} hitSlop={10} style={{ paddingTop: 2 }}><Checkbox on={d.selected && !d.added} /></Pressable>
                  <View style={{ flex: 1, opacity: off ? 0.45 : 1 }}>
                    <View style={st.meta}>
                      <KindMark kind={d.kind} size={8} />
                      <Text style={[st.metaText, { color: colors.muted }]}>{t(`imp.kind.${d.kind}`).toUpperCase()}</Text>
                      <Confidence level={d.confidence} />
                      {d.duplicate ? <Badge title={t('imp.dupBadge')} /> : null}
                      {d.added ? <Badge title={t('imp.addedBadge')} /> : null}
                      <View style={{ flex: 1 }} />
                      {d.page ? <Text style={[st.metaText, { color: colors.muted }]}>{t(paged ? 'imp.pageShort' : 'imp.fragmentShort', { n: d.page })}</Text> : null}
                    </View>
                    <Text style={[st.q, { color: colors.fg }]}>{d.question}</Text>
                    <Text style={{ color: colors.muted, fontSize: 14, marginTop: 2 }} numberOfLines={2}>
                      {d.image ? t('imp.labelsN', { n: d.masks.length }) : d.answer}
                    </Text>
                  </View>
                </Pressable>
              );
            }}
          />
          <View style={[st.bottom, { borderTopColor: colors.line, backgroundColor: colors.bg }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}><Chip title={t('imp.topic', { name: topicName })} icon="folder" active={!!topic} onPress={() => setChoosing(true)} /></View>
              <Pressable onPress={() => setBlitz(!blitz)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Checkbox on={blitz} /><Text style={{ color: colors.fg, fontSize: 14 }}>{t('imp.toBlitz')}</Text>
              </Pressable>
            </View>
            <Pill title={t('imp.addN', { n: selected })} onPress={() => void add()} disabled={!selected} loading={adding} style={{ marginTop: 10 }} />
          </View>
        </>
      )}
      <ChoiceSheet<string>
        visible={choosing} title={t('add.chooseTopic')} selected={topic} onClose={() => setChoosing(false)}
        choices={[
          { label: t('add.noTopic'), value: '' },
          { label: t('imp.newTopic', { name: job.filename.replace(/\.[^.]+$/, '') }), value: 'new' },
          ...topics.map((c) => ({ label: c.name, value: c.uuid })),
        ]}
        onPick={setTopic}
      />
    </Screen>
  );
}

const st = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bar: { height: 8, borderRadius: 999, alignSelf: 'stretch', overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, height: 56 },
  headTitle: { fontSize: 16, fontWeight: '600' },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 20, paddingBottom: 8 },
  kindChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12 },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { fontSize: 11, fontWeight: '600', letterSpacing: 0.4 },
  q: { fontSize: 16, fontWeight: '600', marginTop: 4 },
  bottom: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 6, borderTopWidth: StyleSheet.hairlineWidth },
});
