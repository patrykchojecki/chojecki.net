# frozen_string_literal: true

# Keep the visible date, sitemap and structured data on the snapshot's date.
Jekyll::Hooks.register :site, :post_read do |site|
  page = site.pages.find { |p| p.url == "/stocks/" }
  page.data["last_modified_at"] = site.data.fetch("stocks").fetch("updated") if page
end

# Generate the table and labeled SVG together, including for readers without JS.
module StockChart
  RADIUS = 165

  def stock_chart(holdings)
    total = holdings.sum { |stock| stock.fetch("weight") }
    unless (total - 100).abs < 0.001 && holdings.all? { |s| s["weight"].positive? }
      raise Jekyll::Errors::FatalException, "Stock weights must be positive and total 100%"
    end

    stocks = holdings.sort_by { |stock| -stock["weight"] }.map do |stock|
      stock.merge("percentage" => format("%.2f%%", stock["weight"]))
    end
    # Balance the two sides by weight, then separate neighboring small slices.
    left, right = [[], []]
    stocks.each do |stock|
      side = [left, right].min_by { |group| group.sum { |s| s["weight"] } }
      side << stock
    end
    angle = -Math::PI * right.sum { |s| s["weight"] } / total
    (spread(right) + spread(left).reverse).each do |stock|
      sweep = 2 * Math::PI * stock["weight"] / total
      x, y = point_on_pie(angle + sweep / 2, RADIUS + 4)
      stock["arc"] = "M0 0 L#{point_on_pie(angle).join(' ')} A#{RADIUS} #{RADIUS} 0 " \
                     "#{sweep > Math::PI ? 1 : 0} 1 #{point_on_pie(angle + sweep).join(' ')} Z"
      stock["x"], stock["y"] = x, y
      stock["side"] = x.negative? ? -1 : 1
      angle += sweep
    end

    # Keep labels in arc order with enough room for two lines at phone widths.
    sides = stocks.group_by { |stock| stock["side"] }
    height = [360, sides.values.map(&:size).max * 78].max
    sides.each do |side, group|
      group.sort_by { |stock| stock["y"] }.each_with_index do |stock, index|
        y = ((index + 0.5) * height / group.size - height / 2).round(2)
        stock["label_y"] = y
        stock["line"] = "M#{stock['x']} #{stock['y']} C#{side * 177} #{stock['y']} " \
                        "#{side * 181} #{y} #{side * 207} #{y}"
      end
    end
    { "holdings" => stocks, "view_box" => "-330 #{-height / 2} 660 #{height}" }
  end

  private

  def spread(group)
    # Pair smallest with largest, keeping middle-sized wedges at the poles.
    group.reverse.zip(group).flatten.take(group.size).reverse.rotate(1)
  end

  def point_on_pie(angle, radius = RADIUS)
    [(Math.cos(angle) * radius).round(3), (Math.sin(angle) * radius).round(3)]
  end
end

Liquid::Template.register_filter(StockChart)
