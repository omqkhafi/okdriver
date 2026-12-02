// The correctness corpus: named message sequences with every kind of message, every column shape and the error cases.
import { encodeAll, type Msg, type Encoded } from './oracle.ts';
import { dataStream, mixedStream, fieldDescs } from './streams.ts';

const enc = new TextEncoder();
const b = (s: string): Uint8Array => enc.encode(s);
export interface Case { name: string; msgs: Msg[]; enc: Encoded; pairs: boolean; sampleStep?: number }
const mk = (name: string, msgs: Msg[], o: { pairs?: boolean; sampleStep?: number } = {}): Case =>
  ({ name, msgs, enc: encodeAll(msgs), pairs: o.pairs ?? false, ...(o.sampleStep ? { sampleStep: o.sampleStep } : {}) });

const kitchen: Msg[] = [
  { k: 'AuthOk' }, { k: 'AuthCleartext' }, { k: 'AuthMD5', salt: [0, 255, 1, 128] }, { k: 'AuthSASL', mechs: ['SCRAM-SHA-256'] }, { k: 'AuthSASL', mechs: [] },
  { k: 'AuthSASL', mechs: ['SCRAM-SHA-256', 'SCRAM-SHA-256-PLUS', 'é'] },
  { k: 'AuthSASLContinue', data: [] }, { k: 'AuthSASLContinue', data: [...b('r=abc,s=def,i=4096')] }, { k: 'AuthSASLFinal', data: [0, 1, 2, 3] }, { k: 'AuthSASLFinal', data: [] },
  { k: 'AuthOther', code: 2, data: [] }, { k: 'AuthOther', code: 7, data: [9, 8, 7] }, { k: 'AuthOther', code: -1, data: [1] }, { k: 'AuthOther', code: 2147483647, data: [] },
  { k: 'ParameterStatus', name: 'server_version', value: '17.5' }, { k: 'ParameterStatus', name: '', value: '' }, { k: 'ParameterStatus', name: 'application_name', value: '' },
  { k: 'ParameterStatus', name: 'näme', value: 'wert 日本語 😀' },
  { k: 'BackendKeyData', pid: 0, secret: 0 }, { k: 'BackendKeyData', pid: 2147483647, secret: -2147483648 }, { k: 'BackendKeyData', pid: 4242, secret: -1 },
  { k: 'ReadyForQuery', status: 73 }, { k: 'ReadyForQuery', status: 84 }, { k: 'ReadyForQuery', status: 69 }, { k: 'ReadyForQuery', status: 0 }, { k: 'ReadyForQuery', status: 255 },
  { k: 'ParseComplete' }, { k: 'BindComplete' },
  { k: 'RowDescription', fields: [] }, { k: 'RowDescription', fields: fieldDescs(1) }, { k: 'RowDescription', fields: fieldDescs(8) },
  { k: 'RowDescription', fields: [{ name: '', tableOid: 0, column: 0, typeOid: 0, typeSize: 0, typeMod: 0, format: 0 }, { name: 'spälte 日本', tableOid: 2147483647, column: 32767, typeOid: -1, typeSize: -32768, typeMod: -2147483648, format: 1 }] },
  { k: 'DataRow', columns: [] }, { k: 'DataRow', columns: [null] }, { k: 'DataRow', columns: [new Uint8Array(0)] }, { k: 'DataRow', columns: [b('x')] },
  { k: 'DataRow', columns: [b('1'), null, new Uint8Array(0), b('日本語'), Uint8Array.from([0, 0, 0, 255, 128, 0]), null, null, b('end')] },
  { k: 'DataRow', columns: [null, null, null] }, { k: 'DataRow', columns: Array.from({ length: 40 }, (_, i) => (i % 7 === 0 ? null : b('v' + i))) },
  { k: 'CommandComplete', tag: 'SELECT 3' }, { k: 'CommandComplete', tag: '' }, { k: 'CommandComplete', tag: 'INSERT 0 1' },
  { k: 'ErrorResponse', fields: [] }, { k: 'ErrorResponse', fields: [[83, 'ERROR'], [67, '23505'], [77, 'duplicate key value violates unique constraint "t_pkey"'], [68, 'Key (id)=(1) already exists.']] },
  { k: 'ErrorResponse', fields: [[77, '']] }, { k: 'ErrorResponse', fields: [[255, 'high code byte'], [1, 'low code byte']] },
  { k: 'NoticeResponse', fields: [] }, { k: 'NoticeResponse', fields: [[83, 'NOTICE'], [77, 'notiz 日本語 😀'], [67, '00000']] },
  { k: 'Other', tag: 110, body: [] }, { k: 'Other', tag: 71, body: [0, 0, 1, 0, 3, 4] }, { k: 'Other', tag: 116, body: [0, 1, 0, 0, 0, 23] }, { k: 'Other', tag: 65, body: [...b('ab')] },
  { k: 'Other', tag: 0, body: [1, 2, 3] }, { k: 'Other', tag: 255, body: [] },
  { k: 'ReadyForQuery', status: 73 },
];

const shortRun: Msg[] = [
  { k: 'AuthMD5', salt: [1, 2, 3, 4] }, { k: 'AuthOk' }, { k: 'ParameterStatus', name: 'a', value: 'b' }, { k: 'BackendKeyData', pid: 7, secret: -2 },
  { k: 'ReadyForQuery', status: 73 }, { k: 'ParseComplete' }, { k: 'BindComplete' }, { k: 'RowDescription', fields: fieldDescs(2) },
  { k: 'DataRow', columns: [b('1'), null] }, { k: 'CommandComplete', tag: 'SELECT 1' }, { k: 'NoticeResponse', fields: [[77, 'n']] }, { k: 'ErrorResponse', fields: [[67, 'X']] },
];

const BAD = [0, 1, 3, -1, -5, -2147483648, 1073741829, 2147483647];

export const buildCorpus = (): Case[] => {
  const cases: Case[] = [
    mk('kitchen-sink', kitchen),
    mk('short', shortRun, { pairs: true }),
    mk('login-sasl', [{ k: 'AuthSASL', mechs: ['SCRAM-SHA-256'] }, { k: 'AuthSASLContinue', data: [...b('r=x,s=y,i=1')] }, { k: 'AuthSASLFinal', data: [...b('v=z')] }, { k: 'AuthOk' }, { k: 'ReadyForQuery', status: 73 }]),
    mk('large-frames', [
      { k: 'DataRow', columns: [new Uint8Array(70000).map((_, i) => (i * 31 + 7) & 255), null, b('tail')] },
      { k: 'ParameterStatus', name: 'k'.repeat(300), value: 'v'.repeat(70000) },
      { k: 'DataRow', columns: [new Uint8Array(65531).fill(7)] }, { k: 'ReadyForQuery', status: 73 },
    ], { sampleStep: 4001 }),
    mk('bench-data-head', dataStream().slice(0, 60)),
    mk('bench-mixed-head', mixedStream().slice(0, 140)),
  ];
  for (const len of BAD) {
    const tag = 68;
    cases.push(mk(`bad-length-${len}`, [{ k: 'ReadyForQuery', status: 73 }, { k: 'DataRow', columns: [b('ok')] }, { k: 'BadLength', tag, length: len }], { pairs: false }));
  }
  cases.push(mk('bad-length-first-frame', [{ k: 'BadLength', tag: 90, length: 2 }]));
  return cases;
};
