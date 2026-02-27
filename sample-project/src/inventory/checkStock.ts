// --------------------------------------------------------------------------
// checkStock — Checks real-time stock levels for a given SKU
// --------------------------------------------------------------------------

interface StockLevel {
  sku: string;
  available: number;
  reserved: number;
  warehouse: string;
  updatedAt: string;
}

interface StockCheckResult {
  sku: string;
  inStock: boolean;
  totalAvailable: number;
  warehouses: StockLevel[];
  checkedAt: string;
}

const WAREHOUSE_IDS = ['us-east-1', 'us-west-2', 'eu-central-1'];

async function queryWarehouseStock(warehouseId: string, sku: string): Promise<StockLevel> {
  // In production this queries the inventory database partitioned by warehouse
  console.log(`[inventory] Querying ${warehouseId} for SKU ${sku}`);

  // Simulated — real implementation hits the inventory_levels table
  return {
    sku,
    available: 0,
    reserved: 0,
    warehouse: warehouseId,
    updatedAt: new Date().toISOString(),
  };
}

export async function checkStock(sku: string): Promise<StockCheckResult> {
  if (!sku || sku.trim().length === 0) {
    throw new Error('SKU is required');
  }

  // Query all warehouses in parallel
  const warehouseResults = await Promise.all(
    WAREHOUSE_IDS.map((wh) => queryWarehouseStock(wh, sku))
  );

  const totalAvailable = warehouseResults.reduce(
    (sum, wh) => sum + Math.max(0, wh.available - wh.reserved),
    0
  );

  return {
    sku,
    inStock: totalAvailable > 0,
    totalAvailable,
    warehouses: warehouseResults,
    checkedAt: new Date().toISOString(),
  };
}
