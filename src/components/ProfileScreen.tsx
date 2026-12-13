import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ProfileView, ProfileViewProps } from './ProfileView';
import { AuthView } from './AuthView';
import { THEME } from '../constants/theme';
import { BACKEND } from '../constants/backend';

export function ProfileScreen(props: Omit<ProfileViewProps, 'onLogin'>) {
  const [showLogin, setShowLogin] = useState(false);
  const insets = useSafeAreaInsets();

  if (props.isGuest && showLogin) {
    return (
      <View style={styles.container}>
        <TouchableOpacity
          style={[styles.backButton, { paddingTop: insets.top + 12 }]}
          onPress={() => setShowLogin(false)}
          accessibilityRole="button"
        >
          <Text style={styles.backText}>‹ Continuer en invité</Text>
        </TouchableOpacity>
        <AuthView />
      </View>
    );
  }

  // Sign-in only exists when a backend is configured; otherwise the
  // app is local-first and there is nothing to log into.
  return <ProfileView {...props} onLogin={BACKEND.enabled ? () => setShowLogin(true) : undefined} />;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  backButton: { paddingHorizontal: THEME.spacing.screen, paddingBottom: 12 },
  backText: { color: THEME.colors.textPrimary, fontFamily: THEME.fonts.semibold, fontSize: 15 },
});
