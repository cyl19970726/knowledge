/**
 * Made-up data for tests, the same on every run of a seed. The products stay within 32 bits (mulberry32): with plain numbers they pass 2^53, lose
 * their last digits, and the row soon repeats itself.
 */
export function seededRandom(seed:number){
  let state=seed|0;
  const next=(below:number):number=>{
    state=(state+0x6d2b79f5)|0;
    let mixed=Math.imul(state^state>>>15,state|1);
    mixed^=mixed+Math.imul(mixed^mixed>>>7,mixed|61);
    return Math.floor(((mixed^mixed>>>14)>>>0)/4294967296*below);
  };
  return {next,pick:<T,>(from:readonly T[]):T=>from[next(from.length)]!};
}
