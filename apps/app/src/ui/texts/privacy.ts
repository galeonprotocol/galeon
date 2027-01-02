// SPDX-License-Identifier: GPL-3.0-or-later
// What other people see of a payment before it is sent. The rules are in es.ts. None of these may
// say that a send is private: the amount, the address and the time are public.

export const es = {
  title: 'Qué verán los demás',
  from: 'De',
  to: 'Para',
  amount: 'Monto',
  time: 'Hora del envío',
  public: 'Público',
  hidden: 'No se muestra',
  deducible: 'Se puede deducir',
  origin: 'El pago del que sale',
  others: (count: number) =>
    count === 0
      ? 'Ningún otro pago | podría ser el origen. Cualquiera puede deducir | de qué pago sale.'
      : count === 1
        ? 'Como mucho, otro pago | podría ser el origen.'
        : `Como mucho, otros ${count} pagos | podrían ser el origen.`,
  notYet: 'Esto todavía no le da privacidad: | los pagos aquí son de prueba.',
  open: {
    from: 'El pago que recibió | y quién se lo hizo',
    fromChange:
      'Lo que quedó | de un envío anterior. Se verá que ese envío | fue suyo, | y se puede deducir | quién le pagó',
    to: 'Su dirección',
    nothingHidden: 'Aquí no se oculta nada, | y se podrá ver siempre.',
  },
  same: 'Este monto es igual | al de un pago que recibió.',
  part: 'Una parte de este envío es igual | a un pago que recibió.',
  everything: 'Va a enviar todo | y solo ha recibido un pago.',
  /** `same` and `everything` in one sentence. */
  whole: 'Va a enviar todo, | y es justo el único pago | que recibió.',
  clue: 'Así es fácil deducir | que ese pago era suyo.',
  round: (amount: string) => `Si envía ${amount} USDC, | podrían venir de más pagos.`,
  other: 'Con otro monto | es más difícil.',
  useRound: (amount: string) => `Cambiar a ${amount} USDC`,
  change: 'Cambiar el monto',
  keep: 'Dejar este monto',
}

export const en: typeof es = {
  title: 'What others will see',
  from: 'From',
  to: 'To',
  amount: 'Amount',
  time: 'Time you send it',
  public: 'Public',
  hidden: 'Not shown',
  deducible: 'Can be worked out',
  origin: 'The payment it comes from',
  others: (count) =>
    count === 0
      ? 'No other payment | could be the one behind this. Anyone can work out | which payment it comes from.'
      : `At most ${count} other ${count === 1 ? 'payment' : 'payments'} | could be the one behind this.`,
  notYet: 'This will not hide you yet: | the payments here are tests.',
  open: {
    from: 'The payment you received | and who made it',
    fromChange:
      'What was left | of an earlier send. It will show that the earlier one | was yours, | and who paid you | can be worked out',
    to: 'Your address',
    nothingHidden: 'Nothing is hidden here, | and it will always be visible.',
  },
  same: 'This amount is the same | as a payment you received.',
  part: 'Part of this is the same amount | as a payment you received.',
  everything: 'You are sending everything | and have received only one payment.',
  whole: 'You are sending everything, | and it is exactly | the one payment you received.',
  clue: 'That makes it easy to work out | that the payment was yours.',
  round: (amount) => `If you send ${amount} USDC, | it could come from more payments.`,
  other: 'Another amount | makes it harder.',
  useRound: (amount) => `Change to ${amount} USDC`,
  change: 'Change the amount',
  keep: 'Keep this amount',
}
