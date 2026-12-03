/** One own card: edit question/answer, add to blitz / reset progress, delete. */
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { PictureEditor } from '@/components/picture';
import { Muted, Pill, Screen, TopBar } from '@/components/ui';
import { deleteCards, getCard, resetIntoPool, updateCard, type Card, type PictureDraft } from '@/lib/db';
import { parseMasks, pictureUri } from '@/lib/picture';
import { formatDuration } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useSettings } from '@/lib/settings';

export default function CardScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { colors, t } = useSettings();
  const { scheduleSync, auth } = useSession();
  const [card, setCard] = useState<Card | null>(null);
  const [question, setQuestion] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [picture, setPicture] = useState<PictureDraft>(null);
  const [drawing, setDrawing] = useState(false);

  const load = useCallback(async () => {
    const c = await getCard(db, id);
    setCard(c);
    if (c) {
      setQuestion(c.question);
      setAnswerText(c.answer);
      setPicture(c.image || c.local_image
        ? { local: c.local_image, image: c.image, dirty: !!c.image_dirty, masks: parseMasks(c.masks) } : null);
    }
  }, [db, id]);
  useEffect(() => { void load(); }, [load]);

  if (!card) return <Screen><TopBar left="x" onLeft={() => router.back()} /></Screen>;

  const savedPicture = JSON.stringify(card.image || card.local_image ? [card.local_image, card.image, parseMasks(card.masks)] : null);
  const changed = question.trim() !== card.question || answerText.trim() !== card.answer
    || JSON.stringify(picture ? [picture.local, picture.image, picture.masks] : null) !== savedPicture;
  const save = async () => {
    if (!question.trim() || !(answerText.trim() || picture)) return setNote(t('add.empty'));
    await updateCard(db, card.uuid, question, answerText, picture);
    scheduleSync();
    setNote(t('card.saved'));
    void load();
  };
  const toBlitz = () => {
    const go = async () => { await resetIntoPool(db, [card.uuid]); scheduleSync(); void load(); };
    if (!card.in_pool) return void go();
    Alert.alert(t('card.resetProgress'), t('card.resetConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('conflict.reset'), onPress: () => void go() },
    ]);
  };
  const remove = () => Alert.alert(t('card.delete'), t('card.deleteConfirm'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('lib.delete'), style: 'destructive', onPress: async () => { await deleteCards(db, [card.uuid]); scheduleSync(); router.back(); } },
  ]);

  const now = Date.now();
  const status = card.in_pool
    ? t('card.status', {
        stage: card.stage + 1,
        when: card.next_review_at <= now ? t('card.dueNow') : t('card.dueIn', { t: formatDuration(card.next_review_at - now, t) }),
      })
    : t('card.notInBlitz');
  const field = [st.field, { borderColor: colors.line, color: colors.fg }];

  return (
    <Screen edges={['top', 'bottom']}>
      <TopBar left="x" onLeft={() => router.back()} title={t('card.title')} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 40, gap: 12 }} keyboardShouldPersistTaps="handled" scrollEnabled={!drawing}>
          <TextInput style={field} value={question} onChangeText={(v) => { setQuestion(v); setNote(null); }} placeholder={t('add.question')} placeholderTextColor={colors.muted} multiline />
          <TextInput style={field} value={answerText} onChangeText={(v) => { setAnswerText(v); setNote(null); }} placeholder={picture ? t('add.answerPic') : t('add.answer')} placeholderTextColor={colors.muted} multiline />
          <PictureEditor
            value={picture} uri={picture ? pictureUri({ image: picture.image, local_image: picture.local }, auth?.server) : null}
            onChange={(v) => { setPicture(v); setNote(null); }} onDrawing={setDrawing}
          />
          <Muted style={{ fontSize: 14 }}>{status}</Muted>
          <Pill title={t('card.save')} onPress={save} disabled={!changed} style={{ marginTop: 8 }} />
          <Pill title={card.in_pool ? t('card.resetProgress') : t('card.addToBlitz')} ghost onPress={toBlitz} />
          {note ? <Text style={{ color: colors.fg, textAlign: 'center', fontWeight: '500' }}>{note}</Text> : null}
          <Pressable onPress={remove} style={{ alignItems: 'center', paddingVertical: 18 }}>
            <Text style={{ color: colors.fg, fontSize: 15, fontWeight: '500' }}>{t('card.delete')}</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const st = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, fontSize: 17, minHeight: 92, textAlignVertical: 'top' },
});
