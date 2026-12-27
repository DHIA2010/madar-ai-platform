"use client"

// One platform (27 December 2026): the pages before sign-in always wear Madar One's brand. A
// link from the Madar Business page still carries ?product=business, which only says where the
// visitor came from (the sign-up form sends it on, for the lead). These stay so older screens
// keep compiling.

export function rememberBusinessDoor(on: boolean) {
  void on
}

export function useBusinessDoor(): boolean {
  return false
}
