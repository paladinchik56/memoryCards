/**
 * Add a card. It goes straight into the blitz. The form stays open after
 * adding and remembers the chosen topic, so many cards can be added in a row.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { PictureEditor } from '@/components/picture';
import { ChoiceSheet } from '@/components/sheet';
import { Chip, Muted, Pill, Screen, TopBar } from '@/components/ui';
import { addCard, collections, DuplicateQuestion, getMeta, setMeta, type Collection, type PictureDraft } from '@/lib/db';
import { useSession } from '@/lib/session';
import { useSettings } from '@/lib/settings';

export default function AddCard() {
  const db = useSQLiteContext();
  // Opened from a topic (`?topic=<uuid>` or `none`): that topic is chosen.
  const { topic: fromTopic } = useLocalSearchParams<{ topic?: string }>();
  const { colors, t } = useSettings();
  const { scheduleSync } = useSession();
  const [topics, setTopics] = useState<Collection[]>([]);
  const [topic, setTopic] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [picture, setPicture] = useState<PictureDraft>(null);
  const [drawing, setDrawing] = useState(false);
  const questionRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    (async () => {
      const list = await collections(db);
      setTopics(list);
      if (fromTopic === 'none') {
        setTopic(null);
        await setMeta(db, 'last_topic', null);
      } else if (fromTopic && list.some((c) => c.uuid === fromTopic)) {
        setTopic(fromTopic);
        await setMeta(db, 'last_topic', fromTopic);
      } else {
        const last = await getMeta(db, 'last_topic');
        if (last && list.some((c) => c.uuid === last)) setTopic(last);
      }
    })();
  }, [db, fromTopic]);

  const [choosing, setChoosing] = useState(false);
  const pick = (uuid: string | null) => {
    setTopic(uuid);
    void setMeta(db, 'last_topic', uuid);
  };

  const submit = async () => {
    if (!question.trim() || !(answerText.trim() || picture)) return setNote(t('add.empty'));
    try {
      await addCard(db, question, answerText, topic, picture);
      scheduleSync();
      setQuestion('');
      setAnswerText('');
      setPicture(null);
      setNote(t('add.added'));
      questionRef.current?.focus();
    } catch (e) {
      setNote(e instanceof DuplicateQuestion ? t('add.duplicate') : String(e));
    }
  };

  const topicName = topics.find((c) => c.uuid === topic)?.name ?? t('add.noTopic');
  const field = [st.field, { borderColor: colors.line, color: colors.fg }];
  return (
    <Screen edges={['top', 'bottom']}>
      <TopBar left="x" onLeft={() => router.back()} title={t('add.title')} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled" scrollEnabled={!drawing}>
          <Chip title={topicName} icon="folder" active={!!topic} onPress={() => setChoosing(true)} />
          <View style={{ gap: 12, marginTop: 18 }}>
            <TextInput
              ref={questionRef} style={field} value={question} onChangeText={(v) => { setQuestion(v); setNote(null); }}
              placeholder={t('add.question')} placeholderTextColor={colors.muted} multiline autoFocus
            />
            <TextInput
              style={field} value={answerText} onChangeText={(v) => { setAnswerText(v); setNote(null); }}
              placeholder={picture ? t('add.answerPic') : t('add.answer')} placeholderTextColor={colors.muted} multiline
            />
            <PictureEditor value={picture} uri={picture?.local ?? null} onChange={(v) => { setPicture(v); setNote(null); }} onDrawing={setDrawing} />
          </View>
          <Pill title={t('add.submit')} onPress={submit} style={{ marginTop: 20 }} />
          {note ? <Text style={[st.note, { color: colors.fg }]}>{note}</Text> : <Muted style={st.note}> </Muted>}
        </ScrollView>
      </KeyboardAvoidingView>
      <ChoiceSheet<string | null>
        visible={choosing} title={t('add.chooseTopic')} selected={topic} onClose={() => setChoosing(false)}
        choices={[{ label: t('add.noTopic'), value: null }, ...topics.map((c) => ({ label: c.name, value: c.uuid as string | null }))]}
        onPick={pick}
      />
    </Screen>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: 24, paddingTop: 8, paddingBottom: 40 },
  field: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, fontSize: 17, minHeight: 92, textAlignVertical: 'top' },
  note: { marginTop: 16, textAlign: 'center', fontSize: 14, fontWeight: '500' },
});
