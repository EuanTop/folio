export type AppRoute = 'library' | 'settings' | 'connect';
export function appURL(getURL: (path: string) => string, route: AppRoute = 'library') {
  return getURL('/app.html') + '#/' + (route === 'connect' ? 'library' : route);
}
