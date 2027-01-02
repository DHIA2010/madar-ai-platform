export { AutoPartsPage } from "./components/autoparts-page"
export {
  CashierAutoPartsBar,
  type SaleVehicle,
  saleVehicleNote,
  saleVehicleVisit,
} from "./components/cashier-bar"
export { AutoPartFields, cleanPart, partHasContent } from "./components/part-fields"
export {
  autopartsService,
  type CarFilter,
  EMPTY_PART,
  findPartByNumber,
  isOwnProductId,
  type PartDetails,
  partFitsCar,
  type PartInput,
  partMatchesQuery,
  useAutoPartsIndex,
} from "./services/autoparts.service"
