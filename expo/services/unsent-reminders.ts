import * as Notifications from 'expo-notifications';

// Rappels locaux « Fiche pas encore envoyée » : programmés sur le téléphone, sans serveur (le serveur ne
// sait pas qu'une fiche attend sur l'appareil). La SPA envoie l'état complet (cf
// app-local-first-react-router/src/utils/use-native-unsent-reminder.ts) ; ici on annule toujours tout
// avant de reprogrammer, et on ne programme qu'un nombre fini de rappels (8h et 20h sur les 3 jours
// suivants) : un rappel armé par erreur s'arrête de lui-même.
const IDENTIFIER_PREFIX = 'fiche-non-envoyee-';
const HOURS = [8, 20];
const DAYS = 3;

// Les messages de la SPA peuvent se suivre de près (armer puis annuler) : on les traite dans l'ordre.
let queue: Promise<void> = Promise.resolve();

function nextReminderDates(now: Date): Array<Date> {
  const dates: Array<Date> = [];
  for (let day = 0; day <= DAYS; day++) {
    for (const hour of HOURS) {
      const date = new Date(now);
      date.setDate(now.getDate() + day);
      date.setHours(hour, 0, 0, 0);
      if (date.getTime() > now.getTime() + 60_000) dates.push(date);
    }
  }
  return dates.slice(0, DAYS * HOURS.length);
}

async function cancelAll() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((notification) => notification.identifier.startsWith(IDENTIFIER_PREFIX))
      .map((notification) => Notifications.cancelScheduledNotificationAsync(notification.identifier))
  );
}

async function schedule() {
  let permission = await Notifications.getPermissionsAsync();
  if (permission.status !== 'granted' && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
  }
  if (permission.status !== 'granted') return;
  const dates = nextReminderDates(new Date());
  for (const [index, date] of dates.entries()) {
    await Notifications.scheduleNotificationAsync({
      identifier: `${IDENTIFIER_PREFIX}${index}`,
      content: {
        title: 'Fiche pas encore envoyée',
        body: 'Une fiche est restée sur votre téléphone. Ouvrez Zacharie là où vous captez du réseau pour l’envoyer.',
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
    });
  }
}

export function updateUnsentReminders(pending: boolean) {
  queue = queue
    .then(async () => {
      await cancelAll();
      if (pending) await schedule();
    })
    .catch((error) => console.log('updateUnsentReminders error', error));
  return queue;
}
