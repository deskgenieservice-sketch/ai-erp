---
title: Catering
order: 21
---

# Catering

Entry: the **Catering** board in the **Business** space (for companies with Catering or Hospitality): Recipes, Kitchen Production, Kitchen Issue, Group Meal Billing, Food Cost Analysis; Group Meal Rates are under "Data Entry → Catering". It builds on Store Operations. Menu prices, promotions, store requisitions and transfers come from the **Retail** board, which catering companies also see.

| Document / master | Purpose | Key checks | Default flow |
|---|---|---|---|
| Recipe | A bill of materials. The product is a dish or prep item; components are ingredients, with loss %. Base quantity can be 1 portion or e.g. 10 kg of sauce | No duplicate version or component | Store manager |
| Kitchen production | Turns ingredients into prep / finished items by recipe, in one warehouse | Output must have an approved recipe. Ingredients must be in stock; later lines can use items made by earlier lines | Store manager |
| Kitchen issue | Ingredients issued for group meals, general kitchen use or waste | Enough stock. Waste is flagged for review | Store manager |
| Group meal billing | Bills a customer by date × meal × servings. Price 0 takes the agreed meal rate. Excel import supported | Dates inside the period. A date + meal cannot be billed twice, including on other bills | Store manager → Finance |
| Group meal rate | Customer (+ canteen) + meal → price per serving, with a validity period | — | — |

**Store setup** (Data Entry → Store Operations → Stores):
- **Restaurant**: set the type to *Restaurant* and stock deduction to *Deduct by recipe*. Each dish sold on a daily settlement deducts its ingredients; this is the theoretical usage.
- **Canteen**: set the type to *Canteen* and stock deduction to *No stock deduction*. Ingredient cost comes from kitchen issues.
- **Central kitchen**: just a warehouse. A canteen may share it.

**Typical flow**:
1. **Write recipes**: prep items first, e.g. 10 kg of kung pao sauce, then dishes.
2. **Kitchen production**: make 20 kg of sauce. Its cost is the moving-average cost of the ingredients used.
3. **Store requisition → stock transfer**: send prep items and ingredients to the restaurant warehouse.
4. **Price change**: set the restaurant menu prices.
5. **Daily settlement**: enter dish sales, or import them from the POS export. Approval deducts ingredients by recipe and books cost of sales.
6. **Stock count**: count the restaurant warehouse regularly. A count loss is usage beyond the recipe.

**Group meals**:
- Set breakfast / lunch / dinner rates per customer under *Group Meal Rates*. A rate for a specific canteen takes precedence over an any-canteen rate.
- On a billing, enter servings per day and meal, or import them. Leave the price at 0 to use the agreed rate. Prices below the rate are flagged with the shortfall.
- Ingredient cost comes from kitchen issues with the purpose *Group meals*.

**Vouchers**:
- **Kitchen issue**: Dr cost of sales / Cr inventory, on the store's operating project.
- **Group meal billing**: Dr AR (customer) / Cr store revenue + output VAT.
- **Kitchen production**: an internal stock conversion, so no voucher.

**Food cost analysis**:
- **Dish costing**:
  - Per dish: portion cost (recipe qty incl. loss × ingredient unit cost; prep items without stock are costed from their own recipe), net price, margin per portion and food cost %. Expand a row to see each ingredient.
  - Dishes with sales are classed as Star (popular, high margin), Plowhorse (popular, low margin), Puzzle (unpopular, high margin) or Dog (unpopular, low margin).
- **Food cost & variance**:
  - Per store: revenue including group meals, theoretical usage, issues, count variance, actual usage and cost %.
  - Per ingredient: theoretical qty, count loss and variance %, with the largest losses first.

**Possible later additions**: recording actual yield on production, sold-out dishes, theoretical cost per head for group meals, banquet orders with deposits, delivery-platform reconciliation.
