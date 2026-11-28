import React, { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import { useTheme } from '../theme/ThemeContext';

const API_BASE_URL = 'https://snoti.onrender.com';

  type AuthMode = 'google' | 'credentials';

  interface LoginScreenProps {
    onLoginWithCredentials?: (username: string, password: string) => Promise<unknown>;
  }

  export default function LoginScreen({ onLoginWithCredentials }: LoginScreenProps) {
    const { colors } = useTheme();
    const [authMode, setAuthMode] = useState<AuthMode>('google');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

      const handleGoogleSignIn = () => {
        // On web this opens the Google OAuth redirect in the same tab.
        // On native (Expo), Linking.openURL opens the browser.
        if (typeof window !== 'undefined') {
          window.location.href = `${API_BASE_URL}/api/auth/google`;
        }
      };

      const handleModeSwitch = (mode: AuthMode) => {
        setAuthMode(mode);
        setError(null);
      };

      const handleCredentialsSignIn = async () => {
        const trimmedUser = username.trim();
        if (!trimmedUser || !password) {
          setError('Introdu username și parola.');
          return;
        }

        if (!onLoginWithCredentials) {
          setError('Autentificarea cu user și parolă nu este disponibilă.');
          return;
        }

        try {
          setSubmitting(true);
          setError(null);
          await onLoginWithCredentials(trimmedUser, password);
        } catch (err: any) {
          setError(err?.message || 'Autentificare eșuată.');
        } finally {
          setSubmitting(false);
        }
      };

      const styles = StyleSheet.create({
        container: {
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.background,
          padding: 24,
        },
        card: {
          width: '100%',
          maxWidth: 380,
          backgroundColor: colors.nav,
          borderRadius: 20,
          padding: 28,
          alignItems: 'center',
          borderWidth: 1,
          borderColor: colors.navBorder,
        },
        logo: { fontSize: 44, marginBottom: 10 },
        title: { fontSize: 26, fontWeight: '800', color: colors.text ?? '#fff', marginBottom: 4 },
        subtitle: { fontSize: 14, color: colors.subText ?? '#aaa', textAlign: 'center', marginBottom: 20 },
        modeSwitch: {
          width: '100%',
          flexDirection: 'row',
          backgroundColor: colors.segmentBackground,
          borderRadius: 10,
          padding: 4,
          marginBottom: 22,
          gap: 4,
        },
        modeTab: {
          flex: 1,
          paddingVertical: 8,
          paddingHorizontal: 10,
          borderRadius: 8,
          alignItems: 'center',
          justifyContent: 'center',
        },
        modeTabActive: {
          backgroundColor: colors.segmentActive,
          shadowColor: '#000',
          shadowOpacity: 0.12,
          shadowRadius: 3,
          shadowOffset: { width: 0, height: 1 },
          elevation: 1,
        },
        modeTabText: {
          fontSize: 13,
          fontWeight: '600',
          color: colors.segmentText,
        },
        modeTabTextActive: {
          fontWeight: '700',
          color: colors.segmentTextActive,
        },
        modeDesc: {
          fontSize: 13,
          color: colors.subText ?? '#aaa',
          textAlign: 'center',
          marginBottom: 18,
        },
        btn: {
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: '#4285F4',
          borderRadius: 10,
          paddingVertical: 13,
          paddingHorizontal: 24,
          gap: 10,
        },
        btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
        form: {
          width: '100%',
          gap: 12,
        },
        fieldGroup: {
          width: '100%',
          gap: 5,
        },
        label: {
          fontSize: 12,
          fontWeight: '600',
          color: colors.text,
        },
        input: {
          width: '100%',
          height: 44,
          borderWidth: 1,
          borderColor: colors.inputBorder,
          backgroundColor: colors.inputBackground,
          borderRadius: 10,
          paddingHorizontal: 12,
          color: colors.inputText,
          fontSize: 14,
        },
        passwordRow: {
          width: '100%',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        },
        passwordInput: {
          flex: 1,
        },
        togglePwBtn: {
          height: 44,
          paddingHorizontal: 12,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.inputBorder,
          backgroundColor: colors.inputBackground,
          alignItems: 'center',
          justifyContent: 'center',
        },
        togglePwText: {
          fontSize: 12,
          fontWeight: '600',
          color: colors.subText ?? '#888',
        },
        errorBox: {
          width: '100%',
          backgroundColor: colors.errorBoxBg,
          borderColor: colors.errorBoxBorder,
          borderWidth: 1,
          borderRadius: 10,
          paddingVertical: 9,
          paddingHorizontal: 12,
        },
        errorText: {
          color: colors.errorBoxText,
          fontSize: 12,
          fontWeight: '600',
          textAlign: 'center',
        },
        submitBtn: {
          width: '100%',
          height: 46,
          borderRadius: 10,
          backgroundColor: colors.accentBlue,
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 4,
        },
        submitBtnDisabled: {
          opacity: 0.65,
        },
        submitBtnText: {
          color: '#FFFFFF',
          fontWeight: '700',
          fontSize: 15,
        },
        note: { marginTop: 20, fontSize: 11, color: colors.subText ?? '#888', textAlign: 'center' },
      });

      return (
        <View style={styles.container}>
          <View style={styles.card}>
            <Text style={styles.logo}>📊</Text>
            <Text style={styles.title}>Snotih</Text>
            <Text style={styles.subtitle}>Currency & market monitor.</Text>

            <View style={styles.modeSwitch}>
              <TouchableOpacity
                style={[styles.modeTab, authMode === 'google' && styles.modeTabActive]}
                onPress={() => handleModeSwitch('google')}
                activeOpacity={0.8}
                testID="auth-mode-google"
                accessibilityRole="button"
              >
                <Text style={[styles.modeTabText, authMode === 'google' && styles.modeTabTextActive]}>
                  Google
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modeTab, authMode === 'credentials' && styles.modeTabActive]}
                onPress={() => handleModeSwitch('credentials')}
                activeOpacity={0.8}
                testID="auth-mode-credentials"
                accessibilityRole="button"
              >
                <Text style={[styles.modeTabText, authMode === 'credentials' && styles.modeTabTextActive]}>
                  User / Parolă
                </Text>
              </TouchableOpacity>
            </View>

            {authMode === 'google' ? (
              <>
                <Text style={styles.modeDesc}>Sign in with an authorized Google account.</Text>
                <TouchableOpacity style={styles.btn} onPress={handleGoogleSignIn} activeOpacity={0.85}>
                  <Text style={{ fontSize: 18 }}>G</Text>
                  <Text style={styles.btnText}>Sign in with Google</Text>
                </TouchableOpacity>
              </>
            ) : (
              <View style={styles.form}>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Username</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="ex: cristibp"
                    placeholderTextColor={colors.inputPlaceholder}
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!submitting}
                    returnKeyType="next"
                    testID="login-username-input"
                    accessibilityLabel="Username"
                  />
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Parolă</Text>
                  <View style={styles.passwordRow}>
                    <TextInput
                      style={[styles.input, styles.passwordInput]}
                      placeholder="Introdu parola"
                      placeholderTextColor={colors.inputPlaceholder}
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={!submitting}
                      returnKeyType="done"
                      onSubmitEditing={handleCredentialsSignIn}
                      testID="login-password-input"
                      accessibilityLabel="Password"
                    />
                    <TouchableOpacity
                      style={styles.togglePwBtn}
                      onPress={() => setShowPassword((prev) => !prev)}
                      activeOpacity={0.75}
                      accessibilityLabel={showPassword ? 'Ascunde parola' : 'Arată parola'}
                    >
                      <Text style={styles.togglePwText}>{showPassword ? 'Ascunde' : 'Arată'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {error && (
                  <View style={styles.errorBox} testID="login-error-box">
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
                  onPress={handleCredentialsSignIn}
                  disabled={submitting}
                  activeOpacity={0.85}
                  testID="login-submit-btn"
                  accessibilityRole="button"
                >
                  {submitting ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.submitBtnText}>Autentificare</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}

            <Text style={styles.note}>Access is restricted to authorized users only.</Text>
          </View>
        </View>
      );
    }
