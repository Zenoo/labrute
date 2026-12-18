export enum Host {
  Brute = 'brute',
  LaBrute = 'labrute',
  MyBrute = 'mybrute',
  ElBruto = 'elbruto',
  MeinBrutalo = 'meinbrutalo',
}

export const getHostOrigin = (host: Host) => `https://${host}.eternaltwin.org`;

export const sharedApiOrigin = getHostOrigin(Host.Brute);
export const sharedWebOrigins: readonly string[] = Object.values(Host).map(getHostOrigin);
