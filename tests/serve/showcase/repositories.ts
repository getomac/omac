// omac — the code of the fictional company Acme (world.ts): what each project's repository holds, and what each task changed
// in its worktree. fill.ts makes real git repositories of it, so a task's diff is the one the cockpit reads from git.

export type Files = Record<string, string>;
const lines = (...text: string[]) => `${text.join('\n')}\n`;

const TOTAL = lines(
  "import type { CartItem } from './types';",
  '',
  'export const subtotal = (items: CartItem[]) =>',
  '  items.reduce((sum, item) => sum + item.price * item.quantity, 0);',
  '',
  'export function total(items: CartItem[], shipping: number) {',
  '  return subtotal(items) + shipping;',
  '}',
);
const CHECKOUT = lines(
  "import { total } from '../cart/total';",
  "import { PayButton } from './PayButton';",
  '',
  'export function Checkout({ cart, shipping }: Props) {',
  '  return (',
  '    <form className="checkout">',
  '      <CartLines items={cart.items} />',
  '      <Total amount={total(cart.items, shipping)} />',
  '      <PayButton />',
  '    </form>',
  '  );',
  '}',
);
const PRODUCT_LIST = lines(
  'export function ProductList({ products }: Props) {',
  '  return (',
  '    <ul className="products">',
  '      {products.map((product) => (',
  '        <li key={product.id}>',
  '          <img src={product.image} alt={product.name} />',
  '          <h3>{product.name}</h3>',
  '        </li>',
  '      ))}',
  '    </ul>',
  '  );',
  '}',
);
const PRODUCT = lines(
  'export function ProductPage({ product }: Props) {',
  '  return (',
  '    <main className="product">',
  '      <Gallery images={product.images} />',
  '      <h1>{product.name}</h1>',
  '      <Price amount={product.price} />',
  '      <AddToCart product={product} />',
  '    </main>',
  '  );',
  '}',
);

// By project folder, its first commit.
export const PROJECT_FILES: Record<string, Files> = {
  'acme-shop': {
    'README.md': '# Acme Shop\n\nThe online shop.\n',
    'package.json': lines('{', '  "name": "acme-shop",', '  "scripts": { "dev": "vite", "test": "vitest run", "preview": "vite preview" }', '}'),
    'src/cart/total.ts': TOTAL,
    'src/checkout/Checkout.tsx': CHECKOUT,
    'src/products/ProductList.tsx': PRODUCT_LIST,
    'src/products/ProductPage.tsx': PRODUCT,
  },
  'acme-mobile': {
    'README.md': '# Acme Mobile\n\nThe shop, as an app.\n',
    'src/orders/OrderScreen.tsx': lines(
      'const styles = StyleSheet.create({',
      "  screen: { backgroundColor: '#ffffff' },",
      "  status: { color: '#7a9e87' },",
      '});',
    ),
  },
  'acme-docs': {
    'README.md': '# Acme Docs\n\nThe guides of the Acme API.\n',
    'guides/orders.md': '# Orders\n\nSee [authentication](../auth.md).\n',
  },
};

// By agent, the files its task changed, whole: committed with `message`, or not yet when it has none.
export const TASK_CHANGES: Record<string, { message?: string; files: Files }[]> = {
  'acme-shop-128': [
    {
      message: 'A valid coupon takes its discount off the total',
      files: {
        'src/checkout/coupon.ts': lines(
          "import { coupons } from './coupons';",
          '',
          'export type CouponAnswer =',
          '  | { valid: true; code: string; percent: number }',
          "  | { valid: false; reason: 'unknown' | 'expired' };",
          '',
          'export function checkCoupon(code: string, today: Date): CouponAnswer {',
          '  const coupon = coupons.get(code.trim().toUpperCase());',
          "  if (!coupon) return { valid: false, reason: 'unknown' };",
          "  if (coupon.endsAt < today) return { valid: false, reason: 'expired' };",
          '  return { valid: true, code: coupon.code, percent: coupon.percent };',
          '}',
        ),
        'src/cart/total.ts': lines(
          "import type { CartItem } from './types';",
          '',
          'export const subtotal = (items: CartItem[]) =>',
          '  items.reduce((sum, item) => sum + item.price * item.quantity, 0);',
          '',
          '// The discount never touches the shipping.',
          'export const discountOf = (items: CartItem[], percent: number) =>',
          '  Math.round(subtotal(items) * percent) / 100;',
          '',
          'export function total(items: CartItem[], shipping: number, percent = 0) {',
          '  return subtotal(items) - discountOf(items, percent) + shipping;',
          '}',
        ),
      },
    },
    {
      message: 'The checkout has a coupon field',
      files: {
        'src/checkout/Checkout.tsx': lines(
          "import { useState } from 'react';",
          "import { total } from '../cart/total';",
          "import { CouponField } from './CouponField';",
          "import { PayButton } from './PayButton';",
          '',
          'export function Checkout({ cart, shipping }: Props) {',
          '  const [percent, setPercent] = useState(0);',
          '  return (',
          '    <form className="checkout">',
          '      <CartLines items={cart.items} />',
          '      <CouponField onApply={setPercent} />',
          '      <Total amount={total(cart.items, shipping, percent)} />',
          '      <PayButton />',
          '    </form>',
          '  );',
          '}',
        ),
      },
    },
    {
      files: {
        'src/checkout/CouponField.tsx': lines(
          'export function CouponField({ onApply }: Props) {',
          "  const [code, setCode] = useState('');",
          "  const [error, setError] = useState('');",
          '',
          '  function apply() {',
          '    const answer = checkCoupon(code, new Date());',
          "    setError(answer.valid ? '' : messages[answer.reason]);",
          '    onApply(answer.valid ? answer.percent : 0);',
          '  }',
          '',
          '  return (',
          '    <Field label="Coupon code" error={error}>',
          '      <input value={code} onChange={(event) => setCode(event.target.value)} />',
          '      <button type="button" onClick={apply}>Apply</button>',
          '    </Field>',
          '  );',
          '}',
        ),
      },
    },
  ],
  'acme-shop-134': [
    {
      message: 'The product page says when the order arrives',
      files: {
        'src/products/delivery.ts': lines(
          'const CUT_OFF = 14;',
          '',
          'export function deliveryDate(ordered: Date, days: number) {',
          '  const date = new Date(ordered);',
          '  if (date.getHours() >= CUT_OFF) days += 1;',
          '  date.setDate(date.getDate() + days);',
          '  return date;',
          '}',
        ),
        'src/products/ProductPage.tsx': PRODUCT.replace('      <AddToCart', '      <DeliveryDate days={product.deliveryDays} />\n      <AddToCart'),
      },
    },
  ],
  'acme-shop-125': [
    {
      message: 'Product images load as the customer scrolls',
      files: {
        'src/products/ProductList.tsx': PRODUCT_LIST
          .replace('products.map((product) => (', 'products.map((product, at) => (')
          .replace('          <img src={product.image} alt={product.name} />', lines(
            '          <img',
            '            src={product.image}',
            '            alt={product.name}',
            '            width={480}',
            '            height={480}',
            "            loading={at < FIRST_ROW ? 'eager' : 'lazy'}",
            '          />',
          ).trimEnd())
          .replace('export function', 'const FIRST_ROW = 4;\n\nexport function'),
      },
    },
  ],
  'acme-mobile-39': [
    {
      message: 'The order screen follows the dark mode',
      files: {
        'src/orders/OrderScreen.tsx': lines(
          "import { colors } from '../theme';",
          '',
          'const styles = StyleSheet.create({',
          '  screen: { backgroundColor: colors.background },',
          '  status: { color: colors.success },',
          '});',
        ),
      },
    },
  ],
  'acme-docs-22': [
    {
      files: {
        'guides/quickstart.md': lines('# Quickstart', '', 'From an API key to a first order in five minutes.', '', '## 1. Get a key', '', 'Open **Settings › API keys**, then **New key**.', '', '## 2. Create an order'),
      },
    },
  ],
  'acme-docs-19': [
    { message: 'The guides lead to the right pages', files: { 'guides/orders.md': '# Orders\n\nSee [authentication](./authentication.md).\n' } },
  ],
};
