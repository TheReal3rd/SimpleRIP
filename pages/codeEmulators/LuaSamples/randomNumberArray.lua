local numbers = {}
local counter = 10

while counter ~= 0 do
    local random = math.random()

    table.insert(numbers, random)
    print(random)

    counter = counter - 1
end

print(#numbers)
