# frozen_string_literal: true

# These services accept different thumbnail sizes. Limit rewriting to the
# plain image URLs returned by OpenXBL. Leave previews and other hosts alone.
module XboxImages
  def xbox_srcset(url, kind)
    variants = case url
               when %r{\Ahttps://images-eds-ssl\.xboxlive\.com/image\?url=[\w.-]+(?:&format=png)?\z}
                 # Achievement art is usually 16:9. Its short edge must cover
                 # the square tile even after object-fit crops the sides.
                 kind == "avatar" ? %w[&h=64 &h=128 &h=200] : %w[&w=200 &w=300 &h=300]
               when %r{\Ahttps://store-images\.s-microsoft\.com/image/apps\.[\w.-]+\z}
                 %w[?w=128&h=128 ?w=200&h=200 ?w=300&h=300]
               else
                 return
               end

    # Keep the original for higher display densities and as the img fallback.
    (variants + [""]).each_with_index.map { |query, i| "#{url}#{query} #{i + 1}x" }.join(", ")
  end
end

Liquid::Template.register_filter(XboxImages)
