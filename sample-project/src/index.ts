import express from 'express';
import { processPayment } from './checkout/processPayment';
import { validateCart } from './checkout/validateCart';
import { calculateTax } from './checkout/calculateTax';
import { getUser } from './users/getUser';
import { updateProfile } from './users/updateProfile';
import { checkStock } from './inventory/checkStock';
import { reserveItems } from './inventory/reserveItems';

const app = express();
app.use(express.json());

// Checkout routes
app.post('/api/checkout/pay', async (req, res) => {
  try {
    const result = await processPayment(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/checkout/validate', async (req, res) => {
  try {
    const result = await validateCart(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/checkout/tax', async (req, res) => {
  try {
    const result = await calculateTax(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// User routes
app.get('/api/users/:id', async (req, res) => {
  try {
    const user = await getUser(req.params.id);
    res.json(user);
  } catch (err: any) {
    res.status(404).json({ error: err.message });
  }
});

app.put('/api/users/:id/profile', async (req, res) => {
  try {
    const result = await updateProfile(req.params.id, req.body);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Inventory routes
app.get('/api/inventory/check', async (req, res) => {
  try {
    const stock = await checkStock(req.query.sku as string);
    res.json(stock);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/inventory/reserve', async (req, res) => {
  try {
    const result = await reserveItems(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(409).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`ACME E-Commerce API running on port ${PORT}`);
});
