
// Static café data: menu + table layout. `x`/`z` are metres in the 3D scene,
// `facing` is the direction (degrees, 0 = towards the counter / -z, -90 = towards the window / -x)
// a guest sitting at the table looks in.

export const CATEGORIES = [
  { id: 'coffee', name: 'Coffee', icon: 'coffee' },
  { id: 'tea', name: 'Tea & More', icon: 'leaf' },
  { id: 'cold', name: 'Cold Drinks', icon: 'glass' },
  { id: 'breakfast', name: 'Breakfast', icon: 'egg' },
  { id: 'mains', name: 'Mains', icon: 'utensils' },
  { id: 'snacks', name: 'Snacks', icon: 'sandwich' },
  { id: 'dessert', name: 'Desserts', icon: 'cake' },
];

// prep = minutes of kitchen/bar time for a single portion. Prices are in NRs.
// `image` is filled in automatically: /assets/menu/<id>.jpg is served by the frontend (frontend/public/assets/menu).
const ALL_ITEMS = [
  // ── Coffee ────────────────────────────────────────────────────────────
  { id: 'espresso', category: 'coffee', name: 'Espresso', desc: 'Double shot, rich golden crema', price: 150, prep: 3, icon: 'coffee', veg: true },
  { id: 'americano', category: 'coffee', name: 'Americano', desc: 'Espresso topped with hot water', price: 190, prep: 3, icon: 'coffee', veg: true },
  { id: 'cappuccino', category: 'coffee', name: 'Cappuccino', desc: 'Velvety microfoam, bold espresso', price: 260, prep: 4, icon: 'coffee', veg: true, popular: true },
  { id: 'latte', category: 'coffee', name: 'Caffè Latte', desc: 'Smooth, milky and mellow', price: 280, prep: 4, icon: 'milk', veg: true, popular: true },
  { id: 'flat-white', category: 'coffee', name: 'Flat White', desc: 'Silky micro-foam over a double ristretto', price: 290, prep: 4, icon: 'coffee', veg: true },
  { id: 'mocha', category: 'coffee', name: 'Caffè Mocha', desc: 'Espresso, dark chocolate and steamed milk', price: 320, prep: 5, icon: 'coffee', veg: true, popular: true },
  { id: 'macchiato', category: 'coffee', name: 'Macchiato', desc: 'Espresso “stained” with a dot of foam', price: 220, prep: 3, icon: 'coffee', veg: true },
  { id: 'affogato', category: 'coffee', name: 'Affogato', desc: 'Vanilla gelato drowned in hot espresso', price: 340, prep: 4, icon: 'icecream', veg: true },
  // ── Tea & more ────────────────────────────────────────────────────────
  { id: 'masala-chai', category: 'tea', name: 'Masala Chai', desc: 'Spiced tea simmered with milk', price: 120, prep: 5, icon: 'leaf', veg: true, popular: true },
  { id: 'milk-tea', category: 'tea', name: 'Nepali Milk Tea', desc: 'Strong CTC tea, boiled with milk', price: 100, prep: 4, icon: 'cup', veg: true },
  { id: 'lemon-tea', category: 'tea', name: 'Lemon Tea', desc: 'Black tea, fresh lemon, a touch of sugar', price: 110, prep: 4, icon: 'citrus', veg: true },
  { id: 'ginger-honey', category: 'tea', name: 'Ginger Honey Tea', desc: 'Fresh ginger and local honey, soothing', price: 140, prep: 5, icon: 'leaf', veg: true },
  { id: 'green-tea', category: 'tea', name: 'Jasmine Green Tea', desc: 'Pot of fragrant loose-leaf tea', price: 160, prep: 4, icon: 'leaf', veg: true },
  { id: 'chamomile', category: 'tea', name: 'Chamomile Tea', desc: 'Calming herbal infusion, caffeine-free', price: 170, prep: 4, icon: 'leaf', veg: true },
  { id: 'matcha-latte', category: 'tea', name: 'Matcha Latte', desc: 'Ceremonial grade matcha, steamed milk', price: 340, prep: 4, icon: 'leaf', veg: true },
  { id: 'hot-chocolate', category: 'tea', name: 'Hot Chocolate', desc: 'Thick Belgian chocolate, whipped cream', price: 300, prep: 5, icon: 'cup', veg: true },
  // ── Cold drinks ───────────────────────────────────────────────────────
  { id: 'iced-coffee', category: 'cold', name: 'Cold Brew', desc: 'Slow-steeped for 16 hours, over ice', price: 290, prep: 3, icon: 'glass', veg: true },
  { id: 'iced-latte', category: 'cold', name: 'Iced Latte', desc: 'Espresso and cold milk over ice', price: 300, prep: 3, icon: 'glass', veg: true },
  { id: 'frappe', category: 'cold', name: 'Coffee Frappé', desc: 'Blended iced coffee with whipped cream', price: 340, prep: 5, icon: 'glass', veg: true, popular: true },
  { id: 'mango-lassi', category: 'cold', name: 'Mango Lassi', desc: 'Thick yoghurt drink with ripe mango', price: 220, prep: 4, icon: 'cherry', veg: true },
  { id: 'banana-shake', category: 'cold', name: 'Banana Shake', desc: 'Banana, milk and a drizzle of honey', price: 260, prep: 4, icon: 'milk', veg: true },
  { id: 'oreo-shake', category: 'cold', name: 'Oreo Milkshake', desc: 'Cookies, vanilla ice cream, cold milk', price: 320, prep: 5, icon: 'milk', veg: true },
  { id: 'lemonade', category: 'cold', name: 'Mint Lemonade', desc: 'Fresh lemons, mint, sparkling water', price: 180, prep: 3, icon: 'citrus', veg: true },
  { id: 'mango-smoothie', category: 'cold', name: 'Mango Smoothie', desc: 'Ripe mango, yoghurt, honey', price: 300, prep: 5, icon: 'cherry', veg: true },
  { id: 'mojito', category: 'cold', name: 'Virgin Mojito', desc: 'Lime, mint and soda, no alcohol', price: 250, prep: 4, icon: 'citrus', veg: true },
  // ── Breakfast ─────────────────────────────────────────────────────────
  { id: 'avocado-toast', category: 'breakfast', name: 'Avocado Toast', desc: 'Sourdough, smashed avocado, seeds', price: 450, prep: 8, icon: 'wheat', veg: true, popular: true },
  { id: 'eggs-benedict', category: 'breakfast', name: 'Eggs Benedict', desc: 'Poached eggs, hollandaise, muffin', price: 520, prep: 12, icon: 'egg', veg: false },
  { id: 'omelette', category: 'breakfast', name: 'Cheese Omelette', desc: 'Three eggs, cheddar, herbs, toast', price: 280, prep: 8, icon: 'egg', veg: false },
  { id: 'pancakes', category: 'breakfast', name: 'Berry Pancakes', desc: 'Fluffy stack, maple syrup, berries', price: 380, prep: 12, icon: 'cookie', veg: true },
  { id: 'french-toast', category: 'breakfast', name: 'French Toast', desc: 'Brioche, cinnamon, banana, honey', price: 340, prep: 10, icon: 'cookie', veg: true },
  { id: 'granola-bowl', category: 'breakfast', name: 'Granola Yoghurt Bowl', desc: 'Greek yoghurt, granola, fresh fruit', price: 320, prep: 5, icon: 'salad', veg: true },
  { id: 'croissant', category: 'breakfast', name: 'Butter Croissant', desc: 'Flaky, baked fresh every morning', price: 220, prep: 3, icon: 'croissant', veg: true },
  // ── Mains ─────────────────────────────────────────────────────────────
  { id: 'veg-momo', category: 'mains', name: 'Veg Steam Momo', desc: '10 pcs, cabbage & paneer, tomato achar', price: 220, prep: 14, icon: 'utensils', veg: true, popular: true },
  { id: 'chicken-momo', category: 'mains', name: 'Chicken Steam Momo', desc: '10 pcs, juicy filling, spicy achar', price: 280, prep: 14, icon: 'utensils', veg: false, popular: true },
  { id: 'fried-momo', category: 'mains', name: 'Chicken Fried Momo', desc: '10 pcs, crisp golden, with dipping sauce', price: 320, prep: 16, icon: 'utensils', veg: false },
  { id: 'chowmein', category: 'mains', name: 'Chicken Chowmein', desc: 'Wok-tossed noodles, vegetables, soy', price: 300, prep: 12, icon: 'utensils', veg: false },
  { id: 'thukpa', category: 'mains', name: 'Veg Thukpa', desc: 'Himalayan noodle soup, warm and hearty', price: 320, prep: 12, icon: 'soup', veg: true },
  { id: 'dal-bhat', category: 'mains', name: 'Veg Dal Bhat Set', desc: 'Rice, dal, seasonal tarkari, pickle, papad', price: 480, prep: 15, icon: 'utensils', veg: true },
  { id: 'pesto-pasta', category: 'mains', name: 'Pesto Penne', desc: 'Basil pesto, cherry tomato, parmesan', price: 450, prep: 15, icon: 'utensils', veg: true },
  { id: 'margherita', category: 'mains', name: 'Margherita Pizza', desc: 'Stone-baked, mozzarella, basil', price: 650, prep: 16, icon: 'pizza', veg: true, popular: true },
  { id: 'chicken-burger', category: 'mains', name: 'Crispy Chicken Burger', desc: 'Brioche bun, slaw, house sauce, fries', price: 420, prep: 13, icon: 'sandwich', veg: false },
  { id: 'chicken-bowl', category: 'mains', name: 'Grilled Chicken Bowl', desc: 'Quinoa, greens, lemon dressing', price: 520, prep: 14, icon: 'salad', veg: false },
  { id: 'tomato-soup', category: 'mains', name: 'Roasted Tomato Soup', desc: 'Served with garlic bread', price: 260, prep: 8, icon: 'soup', veg: true },
  // ── Snacks ────────────────────────────────────────────────────────────
  { id: 'fries', category: 'snacks', name: 'Peri-Peri Fries', desc: 'Crisp fries, peri-peri spice, aioli', price: 250, prep: 8, icon: 'utensils', veg: true },
  { id: 'club-sandwich', category: 'snacks', name: 'Club Sandwich', desc: 'Triple-decker with crisp fries', price: 420, prep: 11, icon: 'sandwich', veg: false },
  { id: 'wings', category: 'snacks', name: 'Chicken Wings', desc: '8 pcs, buffalo or honey-garlic glaze', price: 480, prep: 14, icon: 'utensils', veg: false },
  { id: 'samosa-chaat', category: 'snacks', name: 'Samosa Chaat', desc: 'Crushed samosa, chickpeas, yoghurt, chutney', price: 160, prep: 6, icon: 'utensils', veg: true },
  { id: 'spring-rolls', category: 'snacks', name: 'Veg Spring Rolls', desc: '6 pcs, crispy, sweet chilli dip', price: 240, prep: 8, icon: 'utensils', veg: true },
  { id: 'garlic-bread', category: 'snacks', name: 'Cheesy Garlic Bread', desc: 'Toasted baguette, garlic butter, mozzarella', price: 220, prep: 7, icon: 'wheat', veg: true },
  // ── Desserts ──────────────────────────────────────────────────────────
  { id: 'cheesecake', category: 'dessert', name: 'Baked Cheesecake', desc: 'New York style, berry compote', price: 320, prep: 2, icon: 'cake', veg: true, popular: true },
  { id: 'brownie', category: 'dessert', name: 'Warm Brownie', desc: 'Dark chocolate, vanilla ice cream', price: 280, prep: 5, icon: 'cookie', veg: true },
  { id: 'tiramisu', category: 'dessert', name: 'Tiramisu', desc: 'Espresso-soaked sponge, mascarpone, cocoa', price: 360, prep: 2, icon: 'cake', veg: true },
  { id: 'lava-cake', category: 'dessert', name: 'Chocolate Lava Cake', desc: 'Molten centre, served warm', price: 340, prep: 9, icon: 'cake', veg: true },
  { id: 'waffle', category: 'dessert', name: 'Belgian Waffle', desc: 'Crisp waffle, ice cream, chocolate sauce', price: 330, prep: 9, icon: 'cookie', veg: true },
  { id: 'donut', category: 'dessert', name: 'Glazed Donut', desc: 'Soft, fluffy, freshly glazed', price: 150, prep: 2, icon: 'cookie', veg: true },
  { id: 'gelato', category: 'dessert', name: 'Pistachio Gelato', desc: 'Two scoops, crushed pistachio', price: 240, prep: 2, icon: 'icecream', veg: true },
].map((i) => ({ available: true, popular: false, image: `/assets/menu/${i.id}.jpg`, ...i }));

// Seed menu: only items that have a photo. The photos live in the website (frontend/public/assets/menu/<id>.jpg); this list
// says which ones exist, so the API does not need the frontend folder on disk and can be deployed on its own.
// After the first run the menu lives in the database and is managed from the admin dashboard.
const PHOTO_IDS = new Set([
  'affogato', 'americano', 'avocado-toast', 'banana-shake', 'brownie', 'cappuccino', 'chamomile', 'cheesecake',
  'chicken-bowl', 'chicken-burger', 'chicken-momo', 'chowmein', 'club-sandwich', 'croissant', 'dal-bhat',
  'donut', 'eggs-benedict', 'espresso', 'flat-white', 'french-toast', 'fried-momo', 'fries', 'garlic-bread',
  'gelato', 'granola-bowl', 'hot-chocolate', 'iced-coffee', 'iced-latte', 'latte', 'lava-cake', 'lemon-tea',
  'lemonade', 'macchiato', 'mango-lassi', 'margherita', 'masala-chai', 'matcha-latte', 'milk-tea', 'mocha',
  'mojito', 'omelette', 'oreo-shake', 'pancakes', 'pesto-pasta', 'samosa-chaat', 'spring-rolls', 'thukpa',
  'tiramisu', 'tomato-soup', 'waffle',
]);
export const MENU = ALL_ITEMS.filter((i) => PHOTO_IDS.has(i.id));

export const TABLE_DEFS = [
  { id: 1, label: 'W1', zone: 'Window', seats: 2, shape: 'round', x: -5.2, z: -2.6, facing: -90, features: ['Window view', 'Natural light', 'Quiet'], blurb: 'Intimate two-seater beside the tall front windows.' },
  { id: 2, label: 'W2', zone: 'Window', seats: 2, shape: 'round', x: -5.2, z: 0.1, facing: -90, features: ['Window view', 'Natural light', 'Power outlet'], blurb: 'Sunny spot, perfect for a laptop and a latte.' },
  { id: 3, label: 'W3', zone: 'Window', seats: 4, shape: 'square', x: -5.2, z: 2.9, facing: -90, features: ['Window view', 'Natural light', 'Near entrance'], blurb: 'Roomy window table for four with street views.' },
  { id: 4, label: 'C1', zone: 'Counter side', seats: 4, shape: 'square', x: -1.7, z: -1.3, facing: 0, features: ['Near counter', 'Watch the baristas', 'Lively'], blurb: 'Front-row seat to the espresso bar. Quick pick-up.' },
  { id: 5, label: 'C2', zone: 'Counter side', seats: 4, shape: 'square', x: 1.7, z: -1.3, facing: 0, features: ['Near counter', 'Menu board view', 'Lively'], blurb: 'Closest to the pickup counter — food reaches you fast.' },
  { id: 6, label: 'C3', zone: 'Centre', seats: 6, shape: 'long', x: -1.7, z: 2.5, facing: -90, features: ['Great for groups', 'Lots of space', 'Under the pendant lights'], blurb: 'Long communal table, ideal for groups and meetings.' },
  { id: 7, label: 'C4', zone: 'Centre', seats: 2, shape: 'round', x: 1.7, z: 2.5, facing: 90, features: ['Garden view', 'Quiet', 'Plant corner'], blurb: 'Tucked between the plants, looking out to the garden.' },
  { id: 8, label: 'G1', zone: 'Garden side', seats: 4, shape: 'round', x: 5.3, z: -2.4, facing: 90, features: ['Garden view', 'Natural light', 'Peaceful'], blurb: 'Glass-wall table overlooking the leafy garden.' },
  { id: 9, label: 'G2', zone: 'Garden side', seats: 4, shape: 'round', x: 5.3, z: 0.4, facing: 90, features: ['Garden view', 'Natural light', 'Power outlet'], blurb: 'Bright garden-side seat with a quiet corner feel.' },
  { id: 10, label: 'G3', zone: 'Garden side', seats: 2, shape: 'round', x: 5.3, z: 3.1, facing: 90, features: ['Garden view', 'Quiet', 'Romantic'], blurb: 'Our most peaceful two-seater, wrapped in greenery.' },
];

export const FEEDBACK_TAGS = ['Food', 'Drinks', 'Service', 'Speed', 'Ambience', 'Value', 'Cleanliness'];
