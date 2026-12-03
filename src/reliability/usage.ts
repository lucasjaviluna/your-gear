function record(value:unknown):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}

/** Observe only completed assistant messages, not streaming deltas or tool usage.
 * Missing or zero usage on error is unknown, not evidence of zero consumption.
 */
export function reportedUsage(event:unknown):number|'unknown'|undefined{
  if(!record(event)||event.type!=='message_end'||!record(event.message)||event.message.role!=='assistant')return undefined;
  const message=event.message;
  if(!record(message.usage))return 'unknown';
  const total=message.usage.totalTokens;
  if(typeof total!=='number'||!Number.isSafeInteger(total)||total<0||
    (total===0&&(message.stopReason==='error'||message.stopReason==='aborted')))return 'unknown';
  return total;
}
