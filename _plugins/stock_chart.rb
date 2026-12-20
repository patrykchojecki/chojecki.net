# frozen_string_literal: true

require "zlib"

# Keep the visible date, sitemap and structured data on the snapshot's date.
Jekyll::Hooks.register :site, :post_read do |site|
  page = site.pages.find { |p| p.url == "/stocks/" }
  page.data["last_modified_at"] = site.data.fetch("stocks").fetch("updated") if page
end

# Build the portfolio charts with the same data as their accessible tables.
module StockChart
  RADIUS = 178

  # The columns and the table share the same order, values and sign convention.
  # Nil is unpublished. An actual zero still gets a percentage in the table.
  def stock_returns(years, series, cumulative = false)
    keys = series.map { |s| s.fetch("key") }
    years = compound_returns(years, keys) if cumulative
    values = years.flat_map { |year| year.values_at(*keys) }
    low, high, step = return_scale(values.compact)
    scale = 100.0 / (high - low)
    position = ->(value) { format("%.4f%%", (value - low) * scale) }
    ticks = low.step(high, step).map do |tick|
      { "label" => format("%g%%", tick).tr("-", "−"), "position" => position.call(tick), "zero" => tick.zero? }
    end
    rows = years.each_with_index.map do |year, index|
      returns = series.map do |item|
        key = item.fetch("key")
        value = year[key]
        next item if value.nil?

        decimals = cumulative ? 2 : item.fetch("annual_decimals", 2)
        label = format(value.zero? ? "%.*f%%" : "%+.*f%%", decimals, value).tr("-", "−")
        if cumulative
          previous = index.zero? ? 0 : years[index - 1][key]
          item.merge("formatted" => label, "from" => position.call(previous), "to" => position.call(value))
        else
          item.merge("formatted" => label, "start" => position.call([value, 0].min),
                     "length" => format("%.4f%%", value.abs * scale), "negative" => value.negative?)
        end
      end
      year.merge("returns" => returns)
    end
    { "rows" => rows, "ticks" => ticks, "missing" => values.include?(nil) }
  end

  def stock_chart(holdings, companies)
    total = holdings.sum { |stock| stock.fetch("weight") }
    unless (total - 100).abs < 0.001 && holdings.all? { |s| s["weight"].positive? }
      raise Jekyll::Errors::FatalException, "Stock weights must be positive and total 100%"
    end

    ranked = holdings.sort_by { |stock| -stock["weight"] }
    stocks = ranked.map do |stock|
      ticker, weight = stock.values_at("ticker", "weight")
      company = companies.fetch(ticker, {})
      color = company["color"]
      # Newly listed companies get a consistent color and an initial until
      # their logo is available. The horizontal bars all share one scale.
      stock.merge(
        "company" => company.fetch("name", stock["company"]),
        "color" => color || "hsl(#{Zlib.crc32(ticker) % 360} 38% 48%)",
        "mark" => color && ticker,
        "percentage" => format("%.2f%%", weight),
        "relative" => (weight.to_f / ranked.first["weight"]).round(6)
      )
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
      middle = angle + sweep / 2
      x, y = point_on_pie(middle, RADIUS + 7)
      stock["arc"] = "M0 0 L#{point_on_pie(angle).join(' ')} A#{RADIUS} #{RADIUS} 0 " \
                     "#{sweep > Math::PI ? 1 : 0} 1 #{point_on_pie(angle + sweep).join(' ')} Z"
      stock["x"], stock["y"] = x, y
      stock["side"] = x.negative? ? -1 : 1
      place_mark(stock, middle, sweep) if stock["mark"]
      angle += sweep
    end

    # Keep labels in arc order with enough room for two lines at phone widths.
    sides = stocks.group_by { |stock| stock["side"] }
    height = [396, sides.values.map(&:size).max * 76].max
    sides.each do |side, group|
      group.sort_by { |stock| stock["y"] }.each_with_index do |stock, index|
        y = ((index + 0.5) * height / group.size - height / 2).round(2)
        stock["label_y"] = y
        stock["line"] = "M#{stock['x']} #{stock['y']} C#{side * 190} #{stock['y']} " \
                        "#{side * 192} #{y} #{side * 211} #{y}"
      end
    end
    leaders = ranked.first(3)
    { "holdings" => stocks, "radius" => RADIUS,
      "top_three" => format("%.2f%%", leaders.sum { |s| s["weight"] }),
      "leaders" => leaders.map { |s| s["company"].sub(/ \(Class [A-Z]\)\z/, "") },
      "view_box" => "-330 #{-height / 2} 660 #{height}" }
  end

  private

  # Carry the exact growth factor forward. A missing year breaks the chain
  # for that series only, so no later total silently skips a period.
  def compound_returns(years, keys)
    totals = years.map(&:dup)
    keys.each do |key|
      growth = 1
      totals.each do |year|
        if growth && year[key]
          growth *= 1 + Rational(year[key].to_s) / 100
          year[key] = ((growth - 1) * 100).to_f
        else
          growth = year[key] = nil
        end
      end
    end
    totals
  end

  # About four intervals on a 1/2/5 scale, always including the zero line.
  def return_scale(values)
    low, high = (values + [0]).minmax
    return [0, 1, 1] if low == high

    interval = (high - low) / 4.0
    unit = 10.0**Math.log10(interval).floor
    step = [1, 2, 5, 10].find { |n| n * unit >= interval } * unit
    [(low / step).floor * step, (high / step).ceil * step, step]
  end

  # Inscribe a square mark in the sector's largest circle. Always leave
  # smaller slices clear and use the same outside labels for every stock.
  def place_mark(stock, angle, sweep)
    distance = RADIUS / (1 + Math.sin([sweep, Math::PI].min / 2))
    size = [74, (RADIUS - distance) * 1.35].min.round
    return if size < 44

    x, y = point_on_pie(angle, stock["weight"] == 100 ? 0 : distance)
    stock["badge"] = { "x" => (x - size / 2.0).round(2), "y" => (y - size / 2.0).round(2), "size" => size }
  end

  def spread(group)
    # Pair smallest with largest, keeping middle-sized wedges at the poles.
    group.reverse.zip(group).flatten.take(group.size).reverse.rotate(1)
  end

  def point_on_pie(angle, radius = RADIUS)
    [(Math.cos(angle) * radius).round(3), (Math.sin(angle) * radius).round(3)]
  end
end

Liquid::Template.register_filter(StockChart)
