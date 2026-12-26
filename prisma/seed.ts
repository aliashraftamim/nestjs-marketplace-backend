import { PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('password123', 10);

  const admin = await prisma.user.upsert({
    where: { email: 'admin@example.com' },
    update: {},
    create: { email: 'admin@example.com', name: 'Demo Admin', passwordHash, role: Role.ADMIN },
  });
  const seller = await prisma.user.upsert({
    where: { email: 'seller@example.com' },
    update: {},
    create: { email: 'seller@example.com', name: 'Demo Seller', passwordHash, role: Role.SELLER },
  });
  await prisma.user.upsert({
    where: { email: 'buyer@example.com' },
    update: {},
    create: { email: 'buyer@example.com', name: 'Demo Buyer', passwordHash, role: Role.BUYER },
  });

  const demoProducts = [
    { title: 'Handmade Ceramic Mug', description: 'Small-batch stoneware mug, 350ml.', priceCents: 2400, stock: 40 },
    { title: 'Organic Cotton Tote', description: 'Heavyweight canvas tote with inner pocket.', priceCents: 1800, stock: 120 },
    { title: 'Walnut Desk Organiser', description: 'Solid walnut tray for desk essentials.', priceCents: 5900, stock: 15 },
  ];

  for (const product of demoProducts) {
    const existing = await prisma.product.findFirst({
      where: { sellerId: seller.id, title: product.title },
    });
    if (!existing) {
      await prisma.product.create({ data: { ...product, sellerId: seller.id } });
    }
  }

  console.log(`Seeded demo users (admin: ${admin.email}) and ${demoProducts.length} products.`);
  console.log('Demo password for all seeded users: password123');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
