// SPDX-License-Identifier: GPL-3.0-or-later
// Getting paid: the code to share and how it is used. The rules are in es.ts.

export const es = {
  title: 'Su código',
  /** The button that leads here. */
  open: 'Recibir',
  hint: 'Compártalo | con quien le va a pagar.',
  /** For screen readers, in place of the drawing. */
  qr: 'Código QR con su código de Galeon',
  only: 'Solo sirve | si le pagan con Galeon. Otras billeteras | no lo aceptan.',
  seen: 'El código no es secreto: | con él le pagan, | y quien lo tenga puede ver | cuándo se registró su cuenta | y lo que saque sin privacidad.',
  copy: 'Copiar',
  copied: 'Código copiado.',
  notCopied: 'No se pudo copiar. Seleccione el código | y cópielo usted.',
  share: 'Compartir',
  notShared: 'No se pudo compartir. Cópielo | y péguelo en un mensaje.',
  /** Money at the person's own address. The balance is covered until they ask for it. */
  outside: 'Tiene dinero | fuera de su saldo.',
  outsideOf: (amount: string) => `Tiene ${amount} USDC | fuera de su saldo.`,
  outsideWhy:
    'Está en su dirección, | a la vista de todos: | se lo enviaron sin usar su código, | o usted lo sacó sin privacidad. Sigue siendo suyo, | pero esta aplicación | todavía no puede moverlo.',
  outsideNext: 'Para recibir en su saldo, | comparta siempre su código.',
}

export const en: typeof es = {
  title: 'Your code',
  open: 'Get paid',
  hint: 'Share it | with whoever is going to pay you.',
  qr: 'QR code with your Galeon code',
  only: 'It only works | if they pay you with Galeon. Other wallets | don’t accept it.',
  seen: 'The code is not secret: | people pay you with it, | and whoever has it can see | when your account was registered | and what you take out without privacy.',
  copy: 'Copy',
  copied: 'Code copied.',
  notCopied: 'It could not be copied. Select the code | and copy it yourself.',
  share: 'Share',
  notShared: 'It could not be shared. Copy it | and paste it in a message.',
  outside: 'You have money | outside your balance.',
  outsideOf: (amount) => `You have ${amount} USDC | outside your balance.`,
  outsideWhy:
    'It is at your address, | where everyone can see it: | someone sent it without your code, | or you took it out without privacy. It is still yours, | but this app | can’t move it yet.',
  outsideNext: 'To get paid into your balance, | always share your code.',
}
