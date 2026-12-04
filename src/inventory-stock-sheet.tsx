import type { ReactNode } from "react";
import type { inventorySheetColumns, InventorySheetColumnKey } from "./inventory-sheet-columns";
import { categoryForSave, type StockItem } from "./inventory-stock-model";
import { StockPriceCell, type StockPriceEditor } from "./inventory-stock-price";
import "./inventory-stock-sheet.css";

type Columns = ReturnType<typeof inventorySheetColumns>;
type Props = {
  columns: Columns;
  row: StockItem;
  quantity: ReactNode;
  nameNote?: string;
  nameContent?: ReactNode;
  historical?: { location: string };
  priceEditor?: StockPriceEditor;
};

export function StockSheetHeadings({ columns }: { columns: Columns }) {
  return <>{columns.map(column => <th key={column.key} scope="col" data-sheet-column={column.key}>{column.label}</th>)}</>;
}

export function StockSheetCells({ columns, row, quantity, nameNote, nameContent, historical, priceEditor }: Props) {
  const { data } = row.item;
  const price = row.latestPricedPurchase;
  const missingPrice = historical ? "미기록" : "미기재";
  const priced = !historical && price !== null;
  const amount = priced ? (BigInt(row.stock) * BigInt(price.unitPrice)).toLocaleString("ko-KR") + "원" : missingPrice;
  const cells: Record<InventorySheetColumnKey, ReactNode> = {
    serial: row.serial ?? "미확인",
    productCode: row.productCode ?? "미확인",
    name: nameContent ?? <>{row.displayName}{nameNote && <small>{nameNote}</small>}</>,
    spec: data.spec || "—",
    quantity,
    unitPrice: priced ? <span title={price.date + " 확인 입고 단가"}>{price.unitPrice.toLocaleString("ko-KR")}원</span> : missingPrice,
    amount: !historical && priceEditor && row.latestPurchase
      ? <StockPriceCell editor={priceEditor} row={row} amount={amount} />
      : amount,
    location: (historical ? historical.location : data.location) || "기타 위치",
    category: categoryForSave(row.category) || "미분류",
  };
  return <>{columns.map(({ key }) => key === "name"
    ? <th key={key} scope="row" aria-label={row.displayName} data-sheet-column={key}>{cells[key]}</th>
    : <td key={key} data-sheet-column={key}>{cells[key]}</td>)}</>;
}
