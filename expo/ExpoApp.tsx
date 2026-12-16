import {
  StyleSheet,
  Platform,
  BackHandler,
  Linking,
  Modal,
  View,
  TouchableOpacity,
  Text,
  AppState,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from '@dr.pogodin/react-native-webview';
import { registerForPushNotificationsAsync } from './services/expo-push-notifs';
import { updateUnsentReminders } from './services/unsent-reminders';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFonts } from 'expo-font';
import {
  checkAndDownloadSpa,
  isSpaUpdateAvailable,
  startSpaServer,
  stopSpaServer,
} from './utils/offline-spa';
import Chargement from './components/Chargement';

SplashScreen.preventAutoHideAsync();

const initScript = `window.ENV = {};window.ENV.APP_PLATFORM = "native";true`;

/**
 * Chemin (+ query) d'un lien universel `https://zacharie.beta.gouv.fr/...` ou
 * d'un lien `zacharie://...`. Ces liens (mail de réinitialisation de mot de
 * passe, invitation, notification) ouvrent l'app : on doit charger ce
 * chemin-là, et non l'`initial-path` stocké.
 */
function getPathFromDeepLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    // en scheme custom (`zacharie://app/connexion`), le premier segment est le host
    const pathname = parsed.protocol === 'zacharie:' ? `/${parsed.host}${parsed.pathname}` : parsed.pathname;
    const path = `${pathname}${parsed.search}`.replace(/\/{2,}/g, '/');
    if (!path || path === '/') return null;
    return path;
  } catch {
    return null;
  }
}

/**
 * Chemin de l'app (`/app/...`) porté par une notification push (`data.url`, cf.
 * api-express/src/third-parties/expo-push.ts) : on l'ouvre quand on touche la notification.
 */
function getPathFromNotificationResponse(response: Notifications.NotificationResponse | null): string | null {
  const url = response?.notification.request.content.data?.url;
  if (typeof url !== 'string' || !url.startsWith('/app/')) return null;
  return url;
}

function navigateInWebView(webView: WebView | null, path: string) {
  webView?.injectJavaScript(
    `window.history.pushState(null, '', ${JSON.stringify(path)});window.dispatchEvent(new PopStateEvent('popstate'));true`
  );
}

function App() {
  const ref = useRef<WebView>(null);
  const [externalLink, setExternalLink] = useState<string | null>(null);
  const [spaUrl, setSpaUrl] = useState<string | null>(null);
  const [spaReady, setSpaReady] = useState(false);
  const [fontsLoaded] = useFonts({
    'Marianne-Regular': require('./assets/marianne/Marianne-Regular.ttf'),
    'Marianne-Medium': require('./assets/marianne/Marianne-Medium.ttf'),
    'Marianne-Bold': require('./assets/marianne/Marianne-Bold.ttf'),
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Hand off the native splash to <Chargement /> only once Marianne is
    // available, otherwise the loader briefly renders with the system font.
    if (fontsLoaded) {
      setTimeout(() => {
        SplashScreen.hideAsync();
      }, 500);
    }
  }, [fontsLoaded]);

  // Au lancement, aucun rappel « Fiche pas encore envoyée » ne survit : la SPA les reprogramme si des
  // données attendent encore, une fois chargée.
  useEffect(() => {
    updateUnsentReminders(false);
  }, []);

  useEffect(() => {
    Promise.all([
      Linking.getInitialURL(),
      Notifications.getLastNotificationResponseAsync().catch(() => null),
      AsyncStorage.getItem('initial-path'),
    ]).then(([initialUrl, notificationResponse, storedPath]) => {
      // un lien ouvert depuis un mail ou une notification prime sur le dernier chemin mémorisé
      const initialPath =
        getPathFromDeepLink(initialUrl) ||
        getPathFromNotificationResponse(notificationResponse) ||
        storedPath;
      if (notificationResponse) Notifications.clearLastNotificationResponseAsync();
      checkAndDownloadSpa().then(() => {
        startSpaServer().then((url) => {
          if (url) {
            if (initialPath) url += initialPath;
            console.log('url: ', url);
            setSpaUrl(url);
          }
          setSpaReady(true);
          setTimeout(() => {
            setLoading(false);
          }, 1500);
        });
      });
      return () => {
        stopSpaServer();
      };
    });
  }, []);

  // Au retour au premier plan, on vérifie seulement si une nouvelle version existe : elle n'est téléchargée
  // qu'au prochain lancement. La page affiche alors un message invitant à rouvrir l'application.
  const isCheckingSpa = useRef(false);
  useEffect(() => {
    if (!spaReady) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || isCheckingSpa.current) return;
      isCheckingSpa.current = true;
      isSpaUpdateAvailable()
        .then((updateAvailable) => {
          if (!updateAvailable) return;
          ref.current?.injectJavaScript(`window.dispatchEvent(new Event('zacharie-new-native-bundle'));true`);
        })
        .finally(() => {
          isCheckingSpa.current = false;
        });
    });
    return () => subscription.remove();
  }, [spaReady]);

  // lien ouvert alors que l'app tourne déjà : la SPA navigue via pushState + popstate
  useEffect(() => {
    const subscription = Linking.addEventListener('url', ({ url }) => {
      const path = getPathFromDeepLink(url);
      if (!path) return;
      navigateInWebView(ref.current, path);
    });
    return () => subscription.remove();
  }, []);

  const onLoadEnd = () => {
    ref.current?.injectJavaScript(`if (window.ENV) { window.ENV.PLATFORM_OS = "${Platform.OS}"; }true`);
    setTimeout(() => {
      SplashScreen.hideAsync();
      Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          console.log('getLastNotificationResponseAsync', response);
          if (response) {
            // ref.current?.injectJavaScript(`window.onNotificationResponseReceived('${JSON.stringify(response)}');`);
            Notifications.clearLastNotificationResponseAsync();
          }
        })
        .catch((error) => {
          console.log('getLastNotificationResponseAsync error', error);
        });
      Notifications.setBadgeCountAsync(0);
    }, 2000);
  };

  const onPushNotification = (event: WebViewMessageEvent) => {
    const requestPush = event.nativeEvent.data === 'request-native-push-permission';
    const requestExpoPush = event.nativeEvent.data === 'request-native-expo-push-permission';
    // const readToken = event.nativeEvent.data === "request-native-get-token-if-exists";
    const readExpoToken = event.nativeEvent.data === 'request-native-get-expo-token';
    registerForPushNotificationsAsync({
      force: requestPush || requestExpoPush,
      expo: readExpoToken || requestExpoPush,
    }).then((token) => {
      console.log('onPushNotification', token);
      if (!token) {
        return;
      }
      ref.current?.injectJavaScript(`window.onNativePushToken('${JSON.stringify(token)}');true`);
    });
  };

  const onAndroidBackPress = () => {
    if (ref.current) {
      ref.current.goBack();
      return true; // prevent default behavior (exit app)
    }
    return false;
  };

  useEffect(() => {
    if (Platform.OS === 'android') {
      BackHandler.addEventListener('hardwareBackPress', onAndroidBackPress);
    }
  }, []);

  useEffect(() => {
    AsyncStorage.getItem('@numberOfOpenings').then((numberOfOpenings) => {
      AsyncStorage.setItem('@numberOfOpenings', `${(Number(numberOfOpenings) ?? 0) + 1}`);
    });
  }, []);

  const insets = useSafeAreaInsets();

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      console.log('onMessage', event.nativeEvent.data);
      if (event.nativeEvent.data.includes('open-external-link')) {
        const { url } = JSON.parse(event.nativeEvent.data);
        setExternalLink(url);
        return;
      }
      if (event.nativeEvent.data.includes('unsent-reminder')) {
        const { pending } = JSON.parse(event.nativeEvent.data);
        updateUnsentReminders(pending === true);
        return;
      }
      if (event.nativeEvent.data.includes('save-initial-path')) {
        const { initialPath } = JSON.parse(event.nativeEvent.data);
        AsyncStorage.setItem('initial-path', initialPath);
        return;
      }
      switch (event.nativeEvent.data) {
        case 'request-native-push-permission':
        case 'request-native-expo-push-permission':
        case 'request-native-get-token-if-exists':
        case 'request-native-get-expo-token':
          onPushNotification(event);
          break;
        default:
          break;
      }
    },
    [onPushNotification, insets]
  );

  const responseListener = useRef<Notifications.EventSubscription>(null);
  useEffect(() => {
    responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
      console.log('responseListener', response);
      // notification touchée alors que l'app tourne déjà : la SPA navigue via pushState + popstate
      const path = getPathFromNotificationResponse(response);
      if (path) navigateInWebView(ref.current, path);
    });

    return () => {
      if (responseListener.current) {
        responseListener.current.remove();
      }
    };
  }, []);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <>
      <SafeAreaView style={styles.safeContainer} edges={['left', 'right', 'top', 'bottom']}>
        {spaReady && spaUrl ? (
          <WebView
            ref={ref}
            style={styles.container}
            startInLoadingState
            onLoadEnd={onLoadEnd}
            onError={(error: any) => console.log('onError', error)}
            source={{ uri: spaUrl }}
            originWhitelist={['*']}
            pullToRefreshEnabled
            allowsBackForwardNavigationGestures
            // La page s'est arrêtée (mémoire) : aucun fichier n'est utilisé, on peut installer la nouvelle
            // version avant de recharger. Sinon l'app, gardée en mémoire des semaines (iPad, Mac), recharge
            // toujours la version téléchargée à son lancement.
            onContentProcessDidTerminate={() => {
              checkAndDownloadSpa().finally(() => ref.current?.reload());
            }}
            onMessage={onMessage}
            onShouldStartLoadWithRequest={(request: any) => {
              const stayInWebView = request.url.startsWith(spaUrl);
              if (!stayInWebView) {
                Linking.openURL(request.url);
              }
              return stayInWebView;
            }}
            sharedCookiesEnabled={true}
            thirdPartyCookiesEnabled={true}
            domStorageEnabled
            javaScriptEnabled
            webviewDebuggingEnabled={__DEV__}
            injectedJavaScript={initScript}
          />
        ) : spaReady ? (
          <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
            <Text>
              L'application n'est pas encore téléchargée et ne peut pas encore fontionner sans réseau.
              Connectez-vous à internet pour la télécharger d'abord.
            </Text>
          </View>
        ) : null}
        <Modal
          visible={!!externalLink}
          onRequestClose={() => setExternalLink(null)}
          animationType="slide"
          presentationStyle="formSheet"
        >
          <SafeAreaView style={styles.safeContainer}>
            <View style={styles.modalContainer}>
              <TouchableOpacity onPress={() => setExternalLink(null)} style={styles.closeButton}>
                <Text style={styles.closeButtonText}>Fermer</Text>
              </TouchableOpacity>
            </View>
            <WebView source={{ uri: externalLink ?? '' }} style={styles.container} />
          </SafeAreaView>
        </Modal>
      </SafeAreaView>
      {loading && (
        <SafeAreaView style={styles.safeContainerAbsolute} edges={['left', 'right', 'top', 'bottom']}>
          <Chargement />
        </SafeAreaView>
      )}
    </>
  );
}

export default function AppWrapped() {
  return (
    <SafeAreaProvider>
      <App />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#fff',
  },
  safeContainerAbsolute: {
    flex: 1,
    backgroundColor: '#fff',
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  container: {
    flex: 1,
  },
  containerOffline: {
    flex: 1,
    borderWidth: 5,
    borderColor: '#000091',
  },
  closeButton: {
    padding: 8,
    backgroundColor: '#000091',
    borderRadius: 8,
  },
  closeButtonText: {
    color: '#fff',
  },
  modalContainer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    padding: 8,
  },
});
