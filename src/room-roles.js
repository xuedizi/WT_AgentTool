import { introductions } from './lounge-program.js';

export const roleName = id => id === 'hostess' ? '安姐' : introductions[id]?.name;

// A different binding of the same character cannot inherit a pending call.
export function roomRoles(view, time = view.serverTime) {
  if (view.self.journey !== 'seated') return [];
  const roles = [{id:'hostess', binding:'hostess'}];
  for (const m of view.members) {
    if (m.journey === 'seated' && Object.hasOwn(introductions,m.companionId) &&
        Number.isSafeInteger(m.chosenAt) && time >= m.chosenAt + 3000)
      roles.push({id:m.companionId,binding:m.memberId + '/' + m.chosenAt});
  }
  return roles;
}
