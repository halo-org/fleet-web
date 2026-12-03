import { request } from './api.js';
import { disableNotifications } from './notifications.js';

document.getElementById('sign-out').onclick = async () => {
  await disableNotifications().catch((error) => {
    console.warn('Could not turn off notifications.', error);
  });
  await request('/session', { method: 'DELETE' });
  location.replace('/login.html');
};
