Feature: Checkout
  As a customer with products in my cart
  I want to choose a delivery method and pay by card
  So that my order is placed, or I can retry when the payment fails

  Background:
    Given I am logged in as a new customer
    And I have 1 of "Anker ANC Headphones Blue" in my cart

  @Medium
  Scenario: Standard delivery is preselected
    When I open the checkout page
    Then standard delivery is selected

  @High
  Scenario Outline: The delivery cost depends on the method and the subtotal
    Given I am on the checkout page
    When I choose <method> delivery
    Then the order summary shows:
      | subtotal | €79.99     |
      | delivery | <delivery> |
      | total    | <total>    |

    # title-format: <method> delivery costs <delivery>
    Examples:
      | method   | delivery | total  |
      | standard | €0.00    | €79.99 |
      | express  | €9.99    | €89.98 |

  @High
  Scenario: A declined card keeps the cart for a retry
    Given I am on the checkout page
    When I pay with a declined card
    Then I see the payment error "Payment declined. Your card was not charged."
    And the card details are cleared
    And the cart badge shows 1
    And my latest order has the status "payment_failed"
