// SPDX-License-Identifier: GPL-3.0-or-later
// The same texts in English. See es.ts for the rules.
import type { Texts } from './es.js'
import { en as activity } from './activity.js'
import { en as privacy } from './privacy.js'
import { en as receive } from './receive.js'
import { en as words } from './words.js'

export const en: Texts = {
  loading: 'Opening Galeon…',
  noStart: 'Galeon could not open in this browser. Open it in an up-to-date Chrome.',
  testNetwork: 'Test network. Not real money.',
  back: 'Back to the start',
  usdc: (amount) => `${amount} USDC`,
  progress: 'Progress',
  dock: {
    label: 'Tools',
    back: 'Back',
    help: 'Help',
    exit: 'Exit',
    otherLanguage: 'Español',
  },
  exit: {
    title: 'Close | the wallet?',
    body: 'Your 12 words | open it again, | here or on another device. Have them with you | before you close it: nobody else | can give them to you.',
    stay: 'Stay here',
    leave: 'Close the wallet',
  },
  help: {
    title: 'Help',
    close: 'Got it',
    start:
      'For now, Galeon works | on a test network, | with money that is not real. Don’t send | real money here.',
    home: 'USDC is digital money | meant to always be worth | one dollar. If you close or reload this page, | you come back to your wallet | with your 12 words.',
    words: words.help,
    withdraw:
      'An address is like | an account number. If you use a new one each time, | it is harder to tell | that the payments you send | are yours.',
    wait: 'Your own device | prepares what you send, | so it takes | a few seconds. The keys to your money | never leave it.',
    return:
      'When the check is done, | you can send the money | without showing | which payment it came from, | though clues can remain. If you don’t want to wait, | you can still take it out, | but everyone will see, | forever, | that it was yours.',
    questions: [
      {
        question: 'Who can see | my money?',
        answer:
          'Your balance is kept | as if at night: | it cannot be seen from outside. Each payment shows | who made it | and how much it was, | but not who it was for. Whoever pays you | does know it is for you.',
      },
      {
        question: 'What shows | when I send?',
        answer:
          'What you send comes out into the light: | the amount, the address and the time show, | but not which payment it came from. There are still clues. For example, few people using it, | sending exactly what you were paid, | doing it right away | or repeating the address.',
      },
    ],
    site: 'About Galeon',
    newTab: 'opens in another tab',
  },
  address: {
    all: 'Show the full address',
    short: 'Show only the start and the end',
  },
  start: {
    title: 'Receive money | in private',
    body: 'It is simple: a payment arrives | and you send it | wherever you want.',
    create: 'Create a wallet',
  },
  home: {
    title: 'Your balance',
    show: 'Show',
    showLabel: 'Show the balance',
    hide: 'Hide',
    hideLabel: 'Hide the balance',
    covered: 'Balance hidden',
    empty: 'No money | has arrived yet',
    emptyHint: 'When a payment arrives, | you will see it here.',
    reviewing: 'We are checking your payment. When it is ready, | you can send it.',
    returning: 'The money you took out | in the open | is not confirmed yet.',
    ready: 'You can send | your money now.',
    partReady: 'Part of it | is still being checked.',
    withdraw: 'Send',
    address: 'To get paid, | share this code:',
    check: 'Check again',
    updating: 'Updating | your balance…',
    setAside:
      'You were sent a payment | that this wallet | cannot use. It is not in your balance. Tell the person who pays you.',
    outdated: 'We could not update | your balance. It may be out of date.',
  },
  withdraw: {
    amountName: 'Amount',
    destinationName: 'Address',
    title: 'How much | do you want to send?',
    allName: 'All',
    all: (amount) => `All, ${amount} USDC`,
    small: (amount, limit) => `Also add ${amount} USDC from payments under ${limit} USDC`,
    part: 'Part of it',
    partHint: 'You type the amount',
    amount: 'Amount in USDC',
    next: 'Continue',
    nextWith: (amount) => `Continue with ${amount} USDC`,
    destination: (amount) => `Where do you send | ${amount} USDC?`,
    destinationHint: 'Paste the address | of whoever receives it. It can be another one of yours.',
    where: 'Where do I find | an address?',
    whereAnswer:
      'Open the wallet or the exchange | where you want to receive the money. Choose to receive USDC | on the Base network | and copy the address. If you choose another network, | the money can be lost. This is test money, | so an exchange | will not add it to your account.',
    used: 'You already sent money | to this address. If you repeat it, | it is easier to tell | that the payments you send | are yours.',
    change: 'Use another',
    repeat: 'Repeat it',
    placeholder: 'Starts with 0x',
    review: 'Check | before you send',
    left: 'You have left',
    transfers: (count) =>
      `Your money leaves in ${count} transfers | to this address. Anyone can see | that they reach the same place.`,
    final: 'What you send | cannot be undone.',
    submit: (amount) => `Send ${amount} USDC`,
  },
  return: {
    open: 'Take it out in the open',
    title: (amount) => `Take out ${amount} USDC | in the open`,
    choose: 'Choose the payment',
    waiting: 'Being checked',
    checked: 'Checked',
    returning: 'Sent, not confirmed',
    unknown: 'The connection dropped | while sending it.',
    again:
      'If it did not arrive, | you can try again. It can only go out once, | and always to your address. Meanwhile, | you cannot send it | to another address.',
    yours: 'Your address',
    stays: 'It stays in your address. This app | cannot move it yet.',
    needs: 'To send it, your address | needs a little test ETH.',
    stoppedTitle: 'Taking it out | has not finished',
    doneTitle: 'The money | is out',
    done: 'The money is | in your address, | where everyone can see it. This app | cannot move it yet. Keep your 12 words.',
  },
  wait: {
    create: 'Creating | your wallet',
    prepare: 'Preparing | to send',
    'prepare again': 'Preparing to send | again',
    send: 'Sending | your money',
    check: 'Checking | what you sent',
    part: (part, parts) => `Part ${part} of ${parts}.`,
    again: 'Something changed | and it has to be prepared again. It is going well.',
    seconds: 'It takes a few seconds.',
    usual: 'It usually takes | about 10 seconds. Keep the screen open.',
    slow: 'It is taking | a little longer. It is going well, | keep the screen open.',
  },
  done: {
    title: 'Money sent',
    to: 'Sent to',
    close: 'Done',
  },
  stopped: {
    title: 'Sending | has not finished',
    unknownTitle: 'We don’t know | if the money went out',
    nothingSent: 'Nothing was sent. Your money | is still in your balance.',
    partSent: (sent, amount) => `${sent} of ${amount} USDC were already sent.`,
    restKept: 'The rest | is still in your balance.',
    unsureTitle: 'What you sent | is not confirmed yet',
    unsure:
      'All the money went out, | but we could not check | that the network still has it on record. Don’t send anything else yet.',
    limited:
      'The service that sends the money | has reached its limit for today. Don’t send anything else | or close this page.',
    unchecked: 'We could not check | that the network still has them on record.',
    restUnknown: 'We still have to find out | what happened to the rest.',
    keepOpen:
      'Finding out can take | about an hour. If you close the page, | come back with your 12 words | and wait an hour | before sending again.',
    retry: 'Try again',
    check: 'Check now',
  },
  problems: {
    amount: 'Type an amount, | for example 25 or 25.50.',
    'amount changed': 'Your balance changed. Check the amount | and continue again.',
    'only small': 'What you can send now | is small payments. Add them | to send them.',
    'needs small': 'That amount | needs your small payments. Add them | or type a smaller amount.',
    address: 'That address | is not complete | or has a mistake. Copy it again.',
    'own address': 'That address | belongs to this wallet. Use another one.',
    'vault address': 'That address | is the system’s, not a person’s. Use another one.',
    'account address':
      'That address | belongs to a Galeon account. You cannot send them money | from here yet, | because they could not use it. Ask for an address | from another wallet.',
    balance: 'You don’t have that much money. Type a smaller amount.',
    waiting: 'Part of your money | is still being checked. Wait | or send less.',
    returning:
      'Part of your money | may have gone out | in the open | and is not confirmed yet. Send less.',
    'high price': 'Sending it | costs too much right now. Try later.',
    offline: 'You are offline.',
    unknown:
      'The connection dropped | while sending it. Don’t send it again: | first we check this one.',
    expired: 'The money | did not go out in time.',
    changed: 'Too much changed | while we prepared it.',
    download: 'A file | could not be downloaded. Check your internet.',
    file: 'A file of the app | arrived damaged | and we did not use it.',
    spent: 'That money already left | this wallet. Check your balance.',
    sender: 'The service | that sends the money | is not available. Try later.',
    refused:
      'The network refused it, | and that cost a little | of your test ETH. Your money | is still in your balance.',
    'no gas':
      'It needs test ETH | to pay for sending. Ask for a little | for this address | and try again.',
    create: 'The wallet | could not be created. Try again.',
    update:
      'The system changed | and this app is not | up to date yet. For now, | no wallets can be created. Try later.',
    failed: 'Something failed | on this device. Try again.',
  },
  words,
  receive,
  activity,
  privacy,
}
