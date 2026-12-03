/** Profile → AI for imports: provider, own API key (checked by listing its models), model. */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { importError } from '@/components/import';
import { ChoiceSheet } from '@/components/sheet';
import { Chip, Muted, Pill, Screen, Section, TopBar } from '@/components/ui';
import type { AiSettings } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSettings } from '@/lib/settings';

export default function AiSettingsScreen() {
  const { colors, t } = useSettings();
  const { api } = useSession();
  const [data, setData] = useState<AiSettings | null>(null);
  const [provider, setProvider] = useState('anthropic');
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);

  const show = (d: AiSettings) => {
    setData(d);
    setProvider(d.provider);
    setModel(d.model);
    setKey('');
    setNote(d.error ? importError(t, d.error) : d.models.length ? t('ai.ok') : null);
  };
  useEffect(() => {
    api?.aiSettings().then((d) => { setData(d); setProvider(d.provider); setModel(d.model); }).catch((e) => setNote(importError(t, e)));
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (remove = false) => {
    if (!api) return;
    setBusy(true);
    try {
      show(await api.saveAiSettings(remove ? { remove: true } : { provider, key, model }));
    } catch (e) {
      setNote(importError(t, e));
    } finally {
      setBusy(false);
    }
  };

  const field = [st.field, { borderColor: colors.line, color: colors.fg }];
  return (
    <Screen edges={['top', 'bottom']}>
      <TopBar left="x" onLeft={() => router.back()} title={t('ai.title')} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled">
          {!data ? <ActivityIndicator color={colors.muted} /> : (
            <>
              <Muted style={{ fontSize: 14, lineHeight: 20 }}>{t('ai.intro')}</Muted>
              <Section title={t('ai.provider')} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                {data.providers.map((p) => <Chip key={p.value} title={p.name} active={provider === p.value} onPress={() => setProvider(p.value)} />)}
              </View>
              <Section title={t('ai.key')} />
              <TextInput
                style={[field, { marginTop: 6 }]} value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" autoCorrect={false}
                placeholder={data.key_hint && provider === data.provider ? t('ai.keySet', { hint: data.key_hint }) : t('ai.keyPlaceholder')}
                placeholderTextColor={colors.muted}
              />
              <Section title={t('ai.model')} />
              {data.models.length ? (
                <Pressable onPress={() => setChoosing(true)} style={[field, { marginTop: 6, justifyContent: 'center' }]}>
                  <Text style={{ color: colors.fg, fontSize: 16 }}>{model || '—'} ▾</Text>
                </Pressable>
              ) : (
                <TextInput style={[field, { marginTop: 6 }]} value={model} onChangeText={setModel} autoCapitalize="none" autoCorrect={false}
                  placeholder={t('ai.modelHint')} placeholderTextColor={colors.muted} />
              )}
              {note ? <Text style={{ color: colors.fg, fontWeight: '500', marginTop: 14 }}>{note}</Text> : null}
              <Pill title={t('ai.save')} onPress={() => void save()} loading={busy} style={{ marginTop: 18 }} />
              {data.key_hint ? (
                <Pressable onPress={() => void save(true)} style={{ alignItems: 'center', paddingVertical: 14 }}>
                  <Text style={{ color: colors.fg, fontSize: 15 }}>{t('ai.remove')}</Text>
                </Pressable>
              ) : null}
              <Muted style={{ fontSize: 13, lineHeight: 19, marginTop: 14 }}>{t('ai.where')}</Muted>
              {data.server.available ? <Muted style={{ fontSize: 13, lineHeight: 19, marginTop: 8 }}>{t('ai.server', { n: data.server.daily_pages })}</Muted> : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      <ChoiceSheet<string>
        visible={choosing} title={t('ai.model')} selected={model} onClose={() => setChoosing(false)}
        choices={(data?.models ?? []).map((m) => ({ label: m, value: m }))} onPick={setModel}
      />
    </Screen>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: 24, paddingTop: 4, paddingBottom: 40 },
  field: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16, minHeight: 52 },
});
