const appId = '1582424101820305470';
const makeInvite = (permissions: number) =>
  'https://discord.com/oauth2/authorize?client_id=' +
  appId +
  '&permissions=' +
  permissions +
  '&integration_type=0&scope=bot+applications.commands';
export const INVITE_LINKS = {
  readOnly: makeInvite(0),
  fullReview: makeInvite(536871072),
  activateFixes: makeInvite(805306528),
} as const;
