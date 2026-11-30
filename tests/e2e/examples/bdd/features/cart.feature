Feature: Shopping cart
  As a customer
  I want to add products to my cart
  So that I can buy them together, at most 10 units per product

  Background:
    Given I am logged in as a new customer

  @High @smoke
  Scenario: Add a product with the chosen quantity
    When I add 3 of "Spigen Slim Case for iPhone 15" to the cart
    Then I see the cart confirmation "Added to cart."
    And the cart badge shows 3
    And my cart contains:
      | product                        | quantity |
      | Spigen Slim Case for iPhone 15 | 3        |

  @Medium
  Scenario: Adding the same product again merges the quantities
    Given I have 2 of "McDodo Braided USB-C Cable 1.5m Black" in my cart
    When I add 3 of "McDodo Braided USB-C Cable 1.5m Black" to the cart
    Then the cart badge shows 5
    And my cart contains:
      | product                               | quantity |
      | McDodo Braided USB-C Cable 1.5m Black | 5        |

  @Medium
  Scenario: A product cannot exceed 10 units in the cart
    Given I have 8 of "McDodo Braided USB-C Cable 1.5m Black" in my cart
    When I add 3 of "McDodo Braided USB-C Cable 1.5m Black" to the cart
    Then I see the cart error "You can buy at most 10 units of this product."
    And the cart badge shows 8
