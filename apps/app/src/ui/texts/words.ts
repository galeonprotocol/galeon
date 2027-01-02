// SPDX-License-Identifier: GPL-3.0-or-later
// The 12 words: writing them down, checking three, and coming back with them. The rules are in es.ts.

export const es = {
  title: 'Sus 12 palabras',
  advice:
    'Cópielas en papel, en orden | y sin captura de pantalla. Son la única forma | de volver a su billetera. No se las dé a nadie.',
  copied: 'Ya las copié',
  checkTitle: 'Revise | su copia',
  checkHint: 'Escriba estas tres palabras | como están en su papel.',
  place: (place: string) => `Palabra ${place}`,
  wrong: (places: string, many: boolean) =>
    many
      ? `Las palabras ${places} | no son iguales. Vea las palabras otra vez | y corrija su papel.`
      : `La palabra ${places} | no es igual. Vea las palabras otra vez | y corrija su papel.`,
  and: 'y',
  again: 'Ver las palabras otra vez',
  confirm: 'Crear mi billetera',
  checkedTitle: 'Su copia | está bien',
  checked: 'Guárdela. Su billetera tendrá | estas mismas palabras.',
  retry: 'Intentar otra vez',
  help: 'Quien tenga estas palabras | puede sacar su dinero. No se las dé a nadie, | tampoco a quien diga | que es de Galeon. Si las pierde, | nadie puede recuperarlas.',
  comeBack: 'Ya tengo mis 12 palabras',
  restoreTitle: 'Volver con | sus 12 palabras',
  restoreHint:
    'Escríbalas en orden, | con un espacio entre ellas. Las tildes y las mayúsculas | no importan.',
  field: 'Sus 12 palabras',
  open: 'Abrir mi billetera',
  looking: 'Buscando | su billetera',
  lookingHint: 'Puede tardar | un par de minutos. Deje la pantalla abierta.',
  empty: 'Escriba sus 12 palabras.',
  count: (count: string) => `Palabras escritas: ${count}. Tienen que ser 12.`,
  unknown: (words: string, many: boolean) =>
    many
      ? `Estas palabras | no están en la lista: ${words}. Compárelas | con su papel.`
      : `Esta palabra | no está en la lista: ${words}. Compárela | con su papel.`,
  more: (count: string) => `y ${count} más`,
  mismatch:
    'Estas palabras | no van juntas. Alguna es otra | o está en otro lugar. Compárelas | con su papel.',
  noWallet:
    'No encontramos | una billetera | con estas palabras. Compárelas con su papel. Si están bien, | espere un minuto | e intente otra vez.',
  several:
    'Estas palabras | tienen varias billeteras, | y esta aplicación | solo puede abrir una. No abrimos ninguna, | para no mostrarle | solo una parte de su dinero.',
  offline:
    'Sus palabras están bien escritas, | pero no pudimos buscar | su billetera. Revise su internet | e intente otra vez.',
  failed: 'No pudimos abrir | su billetera. Guarde sus palabras | e intente más tarde.',
}

export const en: typeof es = {
  title: 'Your 12 words',
  advice:
    'Copy them on paper, in order | and without a screenshot. They are the only way | back to your wallet. Don’t give them to anyone.',
  copied: 'I copied them',
  checkTitle: 'Check | your copy',
  checkHint: 'Write these three words | as they are on your paper.',
  place: (place) => `Word ${place}`,
  wrong: (places, many) =>
    many
      ? `Words ${places} | are not the same. See the words again | and correct your paper.`
      : `Word ${places} | is not the same. See the words again | and correct your paper.`,
  and: 'and',
  again: 'See the words again',
  confirm: 'Create my wallet',
  checkedTitle: 'Your copy | is right',
  checked: 'Keep it. Your wallet will have | these same words.',
  retry: 'Try again',
  help: 'Whoever has these words | can take your money. Don’t give them to anyone, | not even to someone | who says they are from Galeon. If you lose them, | nobody can get them back.',
  comeBack: 'I have my 12 words',
  restoreTitle: 'Come back with | your 12 words',
  restoreHint:
    'Write them in order, | with a space between them. Accents and capitals | don’t matter.',
  field: 'Your 12 words',
  open: 'Open my wallet',
  looking: 'Looking for | your wallet',
  lookingHint: 'It can take | a couple of minutes. Keep the screen open.',
  empty: 'Write your 12 words.',
  count: (count) => `Words written: ${count}. There have to be 12.`,
  unknown: (words, many) =>
    many
      ? `These words | are not on the list: ${words}. Compare them | with your paper.`
      : `This word | is not on the list: ${words}. Compare it | with your paper.`,
  more: (count) => `and ${count} more`,
  mismatch:
    'These words | don’t belong together. One is another word | or is in another place. Compare them | with your paper.',
  noWallet:
    'We found no wallet | with these words. Compare them with your paper. If they are right, | wait a minute | and try again.',
  several:
    'These words | have several wallets, | and this app | can only open one. We didn’t open any, | so that you don’t see | only part of your money.',
  offline:
    'Your words are written correctly, | but we couldn’t look | for your wallet. Check your internet | and try again.',
  failed: 'We couldn’t open | your wallet. Keep your words | and try later.',
}
