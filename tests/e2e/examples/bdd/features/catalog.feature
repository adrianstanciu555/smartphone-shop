Feature: Product catalog
  As a visitor
  I want to search and filter the catalog without an account
  So that I can find the smartphones and accessories I need

  Background:
    Given I am on the catalog page

  @High @smoke
  Scenario: Search products by name
    When I search for "iphone"
    Then I see 11 products
    And every product name contains "iphone"

  @Medium
  Scenario Outline: Filter products by category
    When I filter by the <category> category
    Then I see <count> products

    # title-format: <category> shows <count> products
    Examples:
      | category          | count |
      | Smartphones       | 25    |
      | Cables            | 15    |
      | Screen protectors | 10    |

  @Low
  Scenario: No product matches the search
    When I search for "no-such-phone-xyz"
    Then I see 0 products
    And I see the no-results message "No products match your search."
