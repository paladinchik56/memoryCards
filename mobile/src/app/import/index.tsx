/**
 * AI import, start: which key will be used, pick a file (or screenshots),
 * topic and language, then upload. Below: recent imports.
 * Online only — parsing and the AI run on the server.
 */
import * as DocumentPicker from 'expo-document-picker';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { importError } from '@/components/import';
import { ChoiceSheet } from '@/components/sheet';
import { Chip, Icon, Muted, Pill, Row, Screen, Section, TopBar } from '@/components/ui';
import type { ImportJob, ImportProvider, PickedFile } from '@/lib/api';
import { collections, type Collection } from '@/lib/db';
import { useSession } from '@/lib/session';
import { useSettings } from '@/lib/settings';

const FILE_TYPES = ['application/pdf', 'text/plain', 'text/markdown', 'text/html', 'application/x-fictionbook+xml', 'application/octet-stream', '*/*'];

export default function NewImport() {
  const db = useSQLiteContext();
  const { colors, t, lang } = useSettings();
  const { api } = useSession();
  const [provider, setProvider] = useState<ImportProvider | null>(null);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [offline, setOffline] = useState(false);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [topics, setTopics] = useState<Collection[]>([]);
  const [topic, setTopic] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>(lang === 'ru' ? 'ru' : 'en');
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    void collections(db).then(setTopics);
    if (!api) return;
    api.imports().then((r) => { setProvider(r.provider); setJobs(r.jobs); setOffline(false); }).catch(() => setOffline(true));
  }, [db, api]));

  const pick = async (shots: boolean) => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({
      type: shots ? ['image/png', 'image/jpeg', 'image/webp'] : FILE_TYPES, multiple: shots, copyToCacheDirectory: true,
    });
    if (res.canceled) return;
    setFiles(res.assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType })));
  };

  const start = async () => {
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const job = await api.startImport(files, topic, language);
      setFiles([]);
      router.push({ pathname: '/import/[id]', params: { id: job.uuid } });
    } catch (e) {
      setError(importError(t, e));
    } finally {
      setBusy(false);
    }
  };

  const status = !provider ? '' : provider.source === 'own'
    ? t('imp.usingOwn', { provider: provider.provider_name, model: provider.model || '—' })
    : provider.source === 'server' ? t('imp.usingServer', { n: provider.pages_left ?? 0 }) : t('imp.noProvider');
  const topicName = topics.find((c) => c.uuid === topic)?.name ?? t('add.noTopic');

  return (
    <Screen edges={['top', 'bottom']}>
      <TopBar left="x" onLeft={() => router.back()} title={t('imp.title')} />
      <ScrollView contentContainerStyle={st.wrap}>
        {!api ? <Muted>{t('imp.needLogin')}</Muted> : offline ? <Muted>{t('imp.needOnline')}</Muted> : (
          <>
            <Muted style={{ fontSize: 14, lineHeight: 20 }}>{t('imp.intro')}</Muted>
            <Pressable onPress={() => router.push('/ai-settings')} style={[st.provider, { borderColor: colors.line }]}>
              {provider ? <Text style={{ color: colors.fg, flex: 1, fontSize: 14 }}>{status}</Text> : <ActivityIndicator color={colors.muted} />}
              <Text style={{ color: colors.muted, fontSize: 13 }}>{t('imp.settings')} ›</Text>
            </Pressable>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <Pressable onPress={() => void pick(false)} style={[st.pick, { borderColor: colors.muted }]}>
                <Icon name="file-text" size={20} />
                <Text style={[st.pickText, { color: colors.fg }]}>{t('imp.pickFile')}</Text>
              </Pressable>
              <Pressable onPress={() => void pick(true)} style={[st.pick, { borderColor: colors.muted }]}>
                <Icon name="image" size={20} />
                <Text style={[st.pickText, { color: colors.fg }]}>{t('imp.pickShots')}</Text>
              </Pressable>
            </View>
            {files.length ? (
              <Text style={{ color: colors.fg, fontWeight: '600', marginTop: 12 }} numberOfLines={3}>{files.map((f) => f.name).join(', ')}</Text>
            ) : <Muted style={{ fontSize: 13, marginTop: 8 }}>{t('imp.formats')}</Muted>}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 18 }}>
              <Chip title={topicName} icon="folder" active={!!topic} onPress={() => setChoosing(true)} />
            </View>
            <Section title={t('imp.language')} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
              <Chip title="Русский" active={language === 'ru'} onPress={() => setLanguage('ru')} />
              <Chip title="English" active={language === 'en'} onPress={() => setLanguage('en')} />
              <Chip title={t('imp.langSource')} active={language === 'source'} onPress={() => setLanguage('source')} />
            </View>
            {error ? <Text style={{ color: colors.fg, fontWeight: '500', marginTop: 14 }}>{error}</Text> : null}
            <Pill title={t('imp.start')} onPress={() => void start()} loading={busy}
              disabled={!files.length || provider?.source == null} style={{ marginTop: 18 }} />

            {jobs.length ? <Section title={t('imp.recent')} /> : null}
            {jobs.map((j) => (
              <Row
                key={j.uuid} title={j.filename}
                subtitle={`${new Date(j.created_at).toLocaleString()} · ${j.status === 'done' ? t('imp.cardsN', { n: j.card_count })
                  : j.status === 'failed' ? t('imp.failed') : t('imp.running')}`}
                onPress={() => router.push({ pathname: '/import/[id]', params: { id: j.uuid } })}
              />
            ))}
          </>
        )}
      </ScrollView>
      <ChoiceSheet<string | null>
        visible={choosing} title={t('add.chooseTopic')} selected={topic} onClose={() => setChoosing(false)}
        choices={[{ label: t('add.noTopic'), value: null }, ...topics.map((c) => ({ label: c.name, value: c.uuid as string | null }))]}
        onPick={setTopic}
      />
    </Screen>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: 24, paddingTop: 4, paddingBottom: 40 },
  provider: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, marginTop: 14 },
  pick: { flex: 1, alignItems: 'center', gap: 8, borderWidth: 1, borderStyle: 'dashed', borderRadius: 18, paddingVertical: 18, paddingHorizontal: 8 },
  pickText: { fontSize: 14, fontWeight: '500', textAlign: 'center' },
});
