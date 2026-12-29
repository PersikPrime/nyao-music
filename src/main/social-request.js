// весь путь целиком: без «..», «//» и чужих адресов вроде /friends/../devices/5
const SOCIAL_PATH = /^\/(profile|nick\/check|users\/search|users\/(?!\.)[A-Za-z0-9_.]{1,24}|friends|friends\/request|friends\/\d+(\/(accept|invite|react|match|mix))?|invites|invites\/[a-z0-9]{6,16}(\/use)?|share|inbox|inbox\/read|blocks|blocks\/\d+)(\?[A-Za-z0-9_.~%=&@+-]*)?$/;

export function allowedSocialRequest(method, path) {
  if (path === '/profile/banner') return method === 'POST';
  return ['GET', 'POST', 'PUT', 'DELETE'].includes(method) && typeof path === 'string' && SOCIAL_PATH.test(path);
}
