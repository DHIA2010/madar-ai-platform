import { describe, expect, it } from "vitest"

import {
  carsInIndex,
  findPartByNumber,
  type PartDetails,
  partFitsCar,
  partMatchesQuery,
} from "./autoparts.service"

const pads: PartDetails = {
  productId: "p1",
  partNumber: "04465-33450",
  altNumbers: ["D1210", "AN-688WK"],
  brand: "Toyota",
  quality: "original",
  shelf: "A-12",
  warrantyDays: 90,
  fitments: [
    { make: "تويوتا", model: "كامري", yearFrom: 2018, yearTo: 2023 },
    { make: "لكزس", model: "", yearFrom: null, yearTo: null },
  ],
}
const oil: PartDetails = {
  productId: "p2",
  partNumber: "5W-30",
  altNumbers: [],
  brand: "Mobil",
  quality: null,
  shelf: null,
  warrantyDays: null,
  fitments: [],
}
const index = new Map([
  [pads.productId, pads],
  [oil.productId, oil],
])

describe("auto parts search", () => {
  it("finds a part by any of its numbers, dashes and spaces aside", () => {
    expect(partMatchesQuery(pads, "0446533450")).toBe(true)
    expect(partMatchesQuery(pads, "04465 334")).toBe(true)
    expect(partMatchesQuery(pads, "d-1210")).toBe(true)
    expect(partMatchesQuery(pads, "an688")).toBe(true)
    expect(partMatchesQuery(pads, "٠٤٤٦٥")).toBe(true)
    expect(partMatchesQuery(pads, "99999")).toBe(false)
    // One character is too little to be a number; a product with no details never matches.
    expect(partMatchesQuery(pads, "4")).toBe(false)
    expect(partMatchesQuery(undefined, "04465")).toBe(false)
  })

  it("finds a part by its brand or its shelf", () => {
    expect(partMatchesQuery(pads, "toyo")).toBe(true)
    expect(partMatchesQuery(pads, "a-12")).toBe(true)
    expect(partMatchesQuery(oil, "mobil")).toBe(true)
  })

  it("takes a whole number typed or scanned as the part itself", () => {
    expect(findPartByNumber(index, "04465-33450")?.productId).toBe("p1")
    expect(findPartByNumber(index, "AN688WK")?.productId).toBe("p1")
    expect(findPartByNumber(index, "5w30")?.productId).toBe("p2")
    expect(findPartByNumber(index, "04465")).toBeNull()
    expect(findPartByNumber(null, "04465-33450")).toBeNull()
  })

  it("shows only the parts that fit the car", () => {
    expect(partFitsCar(pads, { make: "تويوتا", model: "كامري", year: 2020 })).toBe(true)
    expect(partFitsCar(pads, { make: "تويوتا", model: "كامري", year: null })).toBe(true)
    expect(partFitsCar(pads, { make: "تويوتا", model: "", year: null })).toBe(true)
    expect(partFitsCar(pads, { make: "تويوتا", model: "كامري", year: 2015 })).toBe(false)
    expect(partFitsCar(pads, { make: "تويوتا", model: "كورولا", year: 2020 })).toBe(false)
    // A part for every model of the make, any year.
    expect(partFitsCar(pads, { make: "لكزس", model: "ES", year: 2010 })).toBe(true)
    expect(partFitsCar(pads, { make: "نيسان", model: "", year: null })).toBe(false)
    // A part with no cars (an oil) fits none by car, and no make is no search.
    expect(partFitsCar(oil, { make: "تويوتا", model: "", year: null })).toBe(false)
    expect(partFitsCar(pads, { make: "", model: "كامري", year: null })).toBe(false)
  })

  it("lists the makes and models the shop's parts are marked for", () => {
    expect([...carsInIndex(index).entries()]).toEqual([
      ["تويوتا", ["كامري"]],
      ["لكزس", []],
    ])
    expect(carsInIndex(null).size).toBe(0)
  })
})
