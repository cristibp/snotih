import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export default class AppErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error('App rendering failed:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={styles.container} accessibilityRole="alert">
        <Text style={styles.title}>The app could not display this screen.</Text>
        <Text style={styles.message}>Reload to try again. Your saved preferences will be kept.</Text>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => {
            if (typeof window !== 'undefined') window.location.reload();
            else this.setState({ failed: false });
          }}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Reload</Text>
        </TouchableOpacity>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#f8fafc' },
  title: { fontSize: 20, color: '#0f172a', textAlign: 'center', marginBottom: 12 },
  message: { fontSize: 15, color: '#475569', textAlign: 'center', marginBottom: 20 },
  button: { padding: 12, backgroundColor: '#2563eb', borderRadius: 8 },
  buttonText: { color: '#ffffff', fontSize: 16 },
});
