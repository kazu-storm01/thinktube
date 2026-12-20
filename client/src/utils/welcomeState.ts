const DONE_KEY = 'onboarding_done';

function welcomeKey(username: string): string {
  return `${DONE_KEY}:${username}`;
}

export function shouldShowWelcome(username: string): boolean {
  return !localStorage.getItem(welcomeKey(username));
}

export function markWelcomeDone(username: string): void {
  localStorage.setItem(welcomeKey(username), '1');
}
