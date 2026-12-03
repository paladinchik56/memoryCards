import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DB_NAME, migrate } from '@/lib/db';
import { SessionProvider } from '@/lib/session';
import { SettingsProvider, useSettings } from '@/lib/settings';

function Navigator() {
  const { colors, dark } = useSettings();
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="login" />
        <Stack.Screen name="blitz" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="add-card" options={{ presentation: 'modal' }} />
        <Stack.Screen name="cards" />
        <Stack.Screen name="algorithm" />
        <Stack.Screen name="topic-edit" options={{ presentation: 'modal' }} />
        <Stack.Screen name="card/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="account" />
        <Stack.Screen name="simple/index" />
        <Stack.Screen name="simple/[id]" options={{ gestureEnabled: false }} />
        <Stack.Screen name="import/index" />
        <Stack.Screen name="import/[id]" />
        <Stack.Screen name="import/card" />
        <Stack.Screen name="import/source" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
        <Stack.Screen name="ai-settings" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SQLiteProvider databaseName={DB_NAME} onInit={migrate}>
        <SettingsProvider>
          <SessionProvider>
            <Navigator />
          </SessionProvider>
        </SettingsProvider>
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}
